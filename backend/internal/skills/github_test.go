package skills

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

type githubRoundTrip func(*http.Request) (*http.Response, error)

func (f githubRoundTrip) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestGitHubSkillURL(t *testing.T) {
	for _, raw := range []string{"https://github.com/acme/skills", "https://github.com/acme/skills.git", "https://github.com/acme/skills/tree/main/skills/director"} {
		spec, err := parseGitHubSkillURL(raw, "", "")
		if err != nil || spec.Owner != "acme" || spec.Repo != "skills" {
			t.Fatalf("parse %s: %+v %v", raw, spec, err)
		}
		if strings.Contains(raw, "/tree/") && (spec.Ref != "main" || spec.Subdir != "skills/director") {
			t.Fatalf("directory not resolved: %+v", spec)
		}
	}
	for _, raw := range []string{"http://github.com/acme/skills", "https://example.com/acme/skills", "https://github.com.evil.test/acme/skills", "https://token@github.com/acme/skills", "https://github.com/acme/skills?token=secret", "https://github.com/acme/skills/blob/main/SKILL.md", "https://github.com/acme/skills/tree/main/../secret"} {
		if _, err := parseGitHubSkillURL(raw, "", ""); err == nil {
			t.Fatalf("invalid GitHub URL accepted: %s", raw)
		}
	}
	spec, err := parseGitHubSkillURL("https://github.com/acme/skills", "release/v1", "skills/director")
	if err != nil || spec.Ref != "release/v1" || spec.Subdir != "skills/director" {
		t.Fatalf("explicit source: %+v %v", spec, err)
	}
}

func TestGitHubArchiveUpstreamFailures(t *testing.T) {
	for _, stage := range []string{"metadata", "download"} {
		for _, tc := range []struct {
			name      string
			status    int
			remaining string
			want      int
			message   string
		}{
			{"exhausted quota", 403, "0", 429, "访问额度已用完"},
			{"rate limit", 429, "", 429, "访问额度已用完"},
			{"forbidden", 403, "12", 502, "拒绝访问"},
			{"not found", 404, "", 400, "不存在"},
			{"unavailable", 503, "", 502, "HTTP 503"},
		} {
			t.Run(stage+"/"+tc.name, func(t *testing.T) {
				client := &http.Client{Transport: githubRoundTrip(func(req *http.Request) (*http.Response, error) {
					if stage == "download" && req.URL.Host == "api.github.com" {
						return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"sha":"commit-one"}`))}, nil
					}
					return &http.Response{StatusCode: tc.status, Header: http.Header{"X-Ratelimit-Remaining": []string{tc.remaining}}, Body: io.NopCloser(strings.NewReader("private upstream details"))}, nil
				})}
				_, _, _, _, err := fetchGitHubSkillArchive(context.Background(), client, githubSkillSpec{Owner: "acme", Repo: "skills", Ref: "main"})
				var appErr *kernel.AppError
				if !errors.As(err, &appErr) || appErr.Status != tc.want || !strings.Contains(appErr.Message, tc.message) {
					t.Fatalf("unexpected upstream error: %+v", err)
				}
				if strings.Contains(appErr.Message, "private upstream details") {
					t.Fatal("upstream response leaked into public error")
				}
				if tc.want == 429 && (appErr.Reason != kernel.ReasonRateLimited || !appErr.Retryable) {
					t.Fatalf("rate limit is not retryable: %+v", appErr)
				}
			})
		}
	}
}

func TestGitHubArchiveReadTimeout(t *testing.T) {
	for _, stage := range []string{"metadata", "download"} {
		t.Run(stage, func(t *testing.T) {
			client := &http.Client{Transport: githubRoundTrip(func(req *http.Request) (*http.Response, error) {
				if stage == "download" && req.URL.Host == "api.github.com" {
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"sha":"commit-one"}`))}, nil
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(githubTimeoutReader{})}, nil
			})}
			_, _, _, _, err := fetchGitHubSkillArchive(context.Background(), client, githubSkillSpec{Owner: "acme", Repo: "skills", Ref: "main"})
			var appErr *kernel.AppError
			if !errors.As(err, &appErr) || appErr.Status != 504 {
				t.Fatalf("body read timeout lost: %v", err)
			}
		})
	}
}

type githubTimeoutReader struct{}

func (githubTimeoutReader) Read([]byte) (int, error) {
	return 0, &net.DNSError{IsTimeout: true, Err: "test timeout"}
}

func TestGitHubInstallAndManualUpdateKeepPinnedVersions(t *testing.T) {
	s, db := agentSkillFixture(t)
	commit, instruction := "commit-one", "---\nname: Director\ndescription: Storyboard methods\n---\n# First version"
	requests := 0
	failDownload := false
	s.githubClient = &http.Client{Transport: githubRoundTrip(func(req *http.Request) (*http.Response, error) {
		requests++
		var data []byte
		switch {
		case req.URL.Host == "api.github.com" && req.URL.Path == "/repos/acme/skills":
			data = []byte(`{"default_branch":"main"}`)
		case req.URL.Host == "api.github.com" && req.URL.Path == "/repos/acme/skills/commits/main":
			data = []byte(fmt.Sprintf(`{"sha":%q}`, commit))
		case req.URL.Host == "codeload.github.com" && strings.HasPrefix(req.URL.Path, "/acme/skills/zip/"):
			if failDownload {
				return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader("unavailable"))}, nil
			}
			var err error
			data, err = encodeSkillArchive(map[string][]byte{"skills-main/skills/director/SKILL.md": []byte(instruction), "skills-main/skills/director/references/shots.md": []byte("Wide shot")})
			if err != nil {
				return nil, err
			}
		default:
			return nil, fmt.Errorf("unexpected GitHub request: %s", req.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data)), Header: make(http.Header)}, nil
	})}
	ctx := context.Background()
	installed, err := s.InstallGitHubSkill(ctx, "owner", SkillGitHubInstallRequest{URL: "https://github.com/acme/skills", Subdir: "skills/director", Tag: "drama"})
	if err != nil {
		t.Fatal(err)
	}
	if installed.SourceType != "github" || installed.SourceURL != "https://github.com/acme/skills" || installed.SourceRef != "main" || installed.SourceSubdir != "skills/director" || installed.SourceCommit != commit || installed.FileCount != 2 {
		t.Fatalf("source lost: %+v", installed)
	}
	oldPin := Pin{SkillID: installed.SkillID, VersionID: installed.VersionID, ContentHash: installed.ContentHash}
	if _, err := s.UpdateSkill("owner", installed.SkillID, SkillMutationRequest{SkillName: "Local title", Description: "Local description", Tag: "creative"}); err != nil {
		t.Fatal(err)
	}
	unchanged, err := s.SyncGitHubSkill(ctx, "owner", installed.SkillID)
	if err != nil || unchanged.VersionID != installed.VersionID {
		t.Fatalf("unchanged content created version: %+v %v", unchanged, err)
	}
	commit = "commit-two"
	unchanged, err = s.SyncGitHubSkill(ctx, "owner", installed.SkillID)
	if err != nil || unchanged.VersionID != installed.VersionID || unchanged.SourceCommit != commit {
		t.Fatalf("commit-only update: %+v %v", unchanged, err)
	}
	instruction = strings.Replace(instruction, "First version", "Second version", 1)
	commit = "commit-three"
	updated, err := s.SyncGitHubSkill(ctx, "owner", installed.SkillID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.VersionID == installed.VersionID || updated.ContentHash == installed.ContentHash || updated.SourceCommit != commit || updated.SkillName != "Local title" || updated.Description != "Local description" || updated.Tag != "creative" {
		t.Fatalf("manual update failed: %+v", updated)
	}
	old, err := s.AgentVersion("owner", oldPin)
	if err != nil || !strings.Contains(old.Instruction, "First version") {
		t.Fatalf("old pinned version changed: %+v %v", old, err)
	}
	var version model.SkillVersion
	if err := db.First(&version, "id = ?", updated.VersionID).Error; err != nil || version.SourceCommit != commit {
		t.Fatalf("version source commit missing: %+v %v", version, err)
	}
	before := requests
	if _, err := s.SyncGitHubSkill(ctx, "foreign", installed.SkillID); err == nil || requests != before {
		t.Fatal("foreign workspace reached GitHub")
	}
	if _, err := s.InstallGitHubSkill(ctx, "", SkillGitHubInstallRequest{URL: installed.SourceURL}); err == nil || requests != before {
		t.Fatal("missing workspace reached GitHub")
	}
	failDownload = true
	if _, err := s.SyncGitHubSkill(ctx, "owner", installed.SkillID); err == nil {
		t.Fatal("failed download reported success")
	}
	current, err := s.SkillDetail("owner", installed.SkillID)
	if err != nil || current.VersionID != updated.VersionID {
		t.Fatalf("failed download replaced version: %+v %v", current, err)
	}
	var count int64
	if err := db.Model(&model.SkillVersion{}).Where("skill_id = ?", installed.SkillID).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("version count=%d: %v", count, err)
	}
}
