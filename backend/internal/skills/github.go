package skills

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/outbound"
)

type githubSkillSpec struct{ Owner, Repo, Ref, Subdir string }
type githubSkillOrigin struct{ URL, Ref, Subdir, Commit string }

func (s *Service) InstallGitHubSkill(ctx context.Context, userID string, req SkillGitHubInstallRequest) (*SkillItem, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, kernel.Forbidden("无法确定当前工作区")
	}
	spec, err := parseGitHubSkillURL(req.URL, req.Ref, req.Subdir)
	if err != nil {
		return nil, err
	}
	archive, commit, canonicalURL, resolvedRef, err := fetchGitHubSkillArchive(ctx, s.githubClient, spec)
	if err != nil {
		var appErr *kernel.AppError
		if errors.As(err, &appErr) {
			return nil, err
		}
		return nil, kernel.WrapAppError(http.StatusBadGateway, "GitHub 技能读取失败，请检查仓库地址和网络", err)
	}
	return s.createSkillFromArchiveWithOrigin(userID, archive, SkillInstallRequest{Tag: req.Tag}, "github", &githubSkillOrigin{URL: canonicalURL, Ref: resolvedRef, Subdir: spec.Subdir, Commit: commit})
}

func (s *Service) SyncGitHubSkill(ctx context.Context, userID, skillID string) (*SkillItem, error) {
	skill, err := s.ownedSkill(userID, skillID)
	if err != nil {
		return nil, err
	}
	if skill.SourceType != "github" {
		return nil, kernel.BadAuthRequest("只有 GitHub 技能可以手动更新")
	}
	spec, err := parseGitHubSkillURL(skill.SourceURL, skill.SourceRef, skill.SourceSubdir)
	if err != nil {
		return nil, err
	}
	archive, commit, canonicalURL, resolvedRef, err := fetchGitHubSkillArchive(ctx, s.githubClient, spec)
	if err != nil {
		var appErr *kernel.AppError
		if errors.As(err, &appErr) {
			return nil, err
		}
		return nil, kernel.WrapAppError(http.StatusBadGateway, "GitHub 技能更新失败，请稍后重试", err)
	}
	if archive.ContentHash != skill.ContentHash {
		skill.Instruction = string(archive.Files["SKILL.md"])
		if err := s.addSkillArchiveVersionWithOrigin(skill, archive, "github", &githubSkillOrigin{URL: canonicalURL, Ref: resolvedRef, Subdir: spec.Subdir, Commit: commit}); err != nil {
			return nil, err
		}
	} else {
		if commit != skill.SourceCommit {
			skill.SourceURL, skill.SourceRef, skill.SourceSubdir, skill.SourceCommit = canonicalURL, resolvedRef, spec.Subdir, commit
			if err := s.repo.SaveSkill(skill); err != nil {
				return nil, err
			}
		}
	}
	return s.SkillDetail(userID, skill.ID)
}

func parseGitHubSkillURL(rawURL, requestedRef, requestedSubdir string) (githubSkillSpec, error) {
	target, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || target.Scheme != "https" || !strings.EqualFold(target.Host, "github.com") || target.User != nil || target.RawQuery != "" || target.Fragment != "" {
		return githubSkillSpec{}, kernel.BadAuthRequest("请输入公开的 https://github.com 仓库地址")
	}
	parts := strings.Split(strings.Trim(target.Path, "/"), "/")
	if len(parts) < 2 {
		return githubSkillSpec{}, kernel.BadAuthRequest("GitHub 地址必须包含 owner/repository")
	}
	spec := githubSkillSpec{Owner: parts[0], Repo: strings.TrimSuffix(parts[1], ".git"), Ref: strings.TrimSpace(requestedRef), Subdir: strings.Trim(strings.ReplaceAll(strings.TrimSpace(requestedSubdir), "\\", "/"), "/")}
	if len(parts) >= 4 && parts[2] == "tree" {
		if spec.Ref == "" {
			spec.Ref = parts[3]
		}
		if spec.Subdir == "" && len(parts) > 4 {
			spec.Subdir = strings.Join(parts[4:], "/")
		}
	}
	if len(parts) > 2 && (parts[2] != "tree" || len(parts) < 4 || parts[3] == "") {
		return githubSkillSpec{}, kernel.BadAuthRequest("GitHub 地址必须指向仓库根目录或 tree 子目录")
	}
	if !validGitHubName(spec.Owner) || !validGitHubName(spec.Repo) || len(spec.Ref) > 255 {
		return githubSkillSpec{}, kernel.BadAuthRequest("GitHub 仓库地址或分支无效")
	}
	if spec.Subdir != "" {
		normalized, err := normalizeSkillPath(spec.Subdir)
		if err != nil {
			return githubSkillSpec{}, err
		}
		spec.Subdir = normalized
	}
	return spec, nil
}

func fetchGitHubSkillArchive(ctx context.Context, client *http.Client, spec githubSkillSpec) (skillPackageArchive, string, string, string, error) {
	resolvedRef := spec.Ref
	if resolvedRef == "" {
		var repoInfo struct {
			DefaultBranch string `json:"default_branch"`
		}
		if err := githubJSON(ctx, client, fmt.Sprintf("https://api.github.com/repos/%s/%s", url.PathEscape(spec.Owner), url.PathEscape(spec.Repo)), &repoInfo); err != nil {
			return skillPackageArchive{}, "", "", "", err
		}
		resolvedRef = strings.TrimSpace(repoInfo.DefaultBranch)
		if resolvedRef == "" {
			return skillPackageArchive{}, "", "", "", errors.New("GitHub 未返回默认分支")
		}
	}
	var commitInfo struct {
		SHA string `json:"sha"`
	}
	if err := githubJSON(ctx, client, fmt.Sprintf("https://api.github.com/repos/%s/%s/commits/%s", url.PathEscape(spec.Owner), url.PathEscape(spec.Repo), url.PathEscape(resolvedRef)), &commitInfo); err != nil {
		return skillPackageArchive{}, "", "", "", err
	}
	if commitInfo.SHA == "" {
		return skillPackageArchive{}, "", "", "", errors.New("GitHub 未返回提交版本")
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("https://codeload.github.com/%s/%s/zip/%s", url.PathEscape(spec.Owner), url.PathEscape(spec.Repo), url.PathEscape(commitInfo.SHA)), nil)
	if err != nil {
		return skillPackageArchive{}, "", "", "", err
	}
	request.Header.Set("User-Agent", outbound.DefaultOutboundUserAgent)
	response, err := client.Do(request)
	if err != nil {
		return skillPackageArchive{}, "", "", "", githubRequestError("下载 GitHub 技能失败", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return skillPackageArchive{}, "", "", "", githubResponseError(response)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxSkillPackageBytes+1))
	if err != nil {
		return skillPackageArchive{}, "", "", "", githubRequestError("下载 GitHub 技能失败", err)
	}
	if len(data) > maxSkillPackageBytes {
		return skillPackageArchive{}, "", "", "", kernel.BadAuthRequest("GitHub 技能包超过 20MB")
	}
	archive, err := archiveFromZip(data, spec.Subdir)
	if err != nil {
		return skillPackageArchive{}, "", "", "", err
	}
	return archive, commitInfo.SHA, fmt.Sprintf("https://github.com/%s/%s", spec.Owner, spec.Repo), resolvedRef, nil
}

func validGitHubName(value string) bool {
	if value == "" || value == "." || value == ".." || len(value) > 100 {
		return false
	}
	for _, char := range value {
		if !(char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' || char >= '0' && char <= '9' || char == '-' || char == '_' || char == '.') {
			return false
		}
	}
	return true
}

func githubJSON(ctx context.Context, client *http.Client, target string, output any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return err
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("User-Agent", outbound.DefaultOutboundUserAgent)
	response, err := client.Do(request)
	if err != nil {
		return githubRequestError("读取 GitHub 信息失败", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return githubResponseError(response)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(output); err != nil {
		return githubRequestError("GitHub 返回的信息无法读取", err)
	}
	return nil
}

func githubResponseError(response *http.Response) error {
	switch {
	case response.StatusCode == http.StatusTooManyRequests || response.StatusCode == http.StatusForbidden && response.Header.Get("X-RateLimit-Remaining") == "0":
		return kernel.RateLimited("GitHub API 访问额度已用完，请稍后重试，或切换系统代理出口后重试")
	case response.StatusCode == http.StatusNotFound:
		return kernel.BadAuthRequest("GitHub 仓库或分支不存在，或仓库不是公开仓库")
	case response.StatusCode == http.StatusForbidden:
		return kernel.NewAppError(http.StatusBadGateway, "GitHub 拒绝访问，请检查仓库是否公开及系统代理设置")
	default:
		return kernel.NewAppError(http.StatusBadGateway, fmt.Sprintf("GitHub 请求失败（HTTP %d），请稍后重试", response.StatusCode))
	}
}

func githubRequestError(message string, err error) error {
	var appErr *kernel.AppError
	if errors.As(err, &appErr) {
		return err
	}
	var networkErr net.Error
	if errors.As(err, &networkErr) && networkErr.Timeout() {
		return kernel.WrapAppError(http.StatusGatewayTimeout, "GitHub 请求超时，请检查系统代理或网络后重试", err)
	}
	return kernel.WrapAppError(http.StatusBadGateway, message+"，请检查系统代理或网络后重试", err)
}
