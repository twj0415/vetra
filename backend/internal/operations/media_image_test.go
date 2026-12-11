package operations

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"path/filepath"
	"testing"
)

type conversationMediaDomain struct {
	*mediaDomain
	revoked bool
}

func (d *conversationMediaDomain) ValidateConversationMediaReference(userID, conversationID, resourceID string) error {
	if d.revoked || userID != d.owner || conversationID != "chat" || resourceID != "resource" {
		return PermissionDenied("media_not_referenced", "unreferenced conversation output")
	}
	return nil
}

func TestConversationImageHistoryReadsAndRevalidates(t *testing.T) {
	var input bytes.Buffer
	if err := png.Encode(&input, image.NewRGBA(image.Rect(0, 0, 80, 40))); err != nil {
		t.Fatal(err)
	}
	d := &conversationMediaDomain{mediaDomain: &mediaDomain{owner: "owner", mimeType: "image/png", data: input.Bytes()}}
	args := mediaArgs{ConversationID: "chat", ResourceID: "resource"}
	for round := 0; round < 2; round++ {
		overview, err := mediaTestCall(t, d, "media.overview", args)
		if err != nil || len(overview.Content) != 1 || overview.Source.ConversationID != "chat" {
			t.Fatalf("round %d overview=%+v err=%v", round, overview, err)
		}
		args.ExpectedVersion, args.Mode = overview.Source.Version, "frames"
		inspected, err := mediaTestCall(t, d, "media.inspect", args)
		if err != nil || len(inspected.Content) != 1 || inspected.Content[0].Source.ConversationID != "chat" {
			t.Fatalf("round %d inspect=%+v err=%v", round, inspected, err)
		}
	}
	opens := d.opens
	for _, invalid := range []mediaArgs{
		{ConversationID: "other", ResourceID: "resource"},
		{ConversationID: "chat", ResourceID: "foreign"},
		{ConversationID: "chat"},
		{ConversationID: "chat", ResourceID: "resource", AssetID: "asset"},
		{ConversationID: "chat", ResourceID: "resource", CanvasID: "canvas", NodeID: "node"},
	} {
		if _, err := mediaTestCall(t, d, "media.overview", invalid); err == nil {
			t.Fatalf("accepted invalid reference: %+v", invalid)
		}
	}
	d.revoked = true
	if _, err := mediaTestCall(t, d, "media.inspect", args); AsError(err).Reason != "media_not_referenced" {
		t.Fatalf("accepted revoked output: %v", err)
	}
	if d.opens != opens {
		t.Fatal("unauthorized references opened resource bytes")
	}
}

func TestStillImageReferenceWithoutMediaBinaries(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	t.Setenv("CANVAS_FFMPEG_PATH", filepath.Join(t.TempDir(), "missing-ffmpeg"))
	t.Setenv("CANVAS_FFPROBE_PATH", filepath.Join(t.TempDir(), "missing-ffprobe"))
	for _, format := range []string{"png", "jpeg", "gif"} {
		t.Run(format, func(t *testing.T) {
			var input bytes.Buffer
			picture := image.NewRGBA(image.Rect(0, 0, 800, 400))
			var err error
			switch format {
			case "png":
				err = png.Encode(&input, picture)
			case "jpeg":
				err = jpeg.Encode(&input, picture, nil)
			case "gif":
				err = gif.Encode(&input, picture, nil)
			}
			if err != nil {
				t.Fatal(err)
			}
			d := &mediaDomain{owner: "owner", mimeType: "image/" + format, data: input.Bytes()}
			args := mediaArgs{AssetID: "asset", ResourceID: "resource"}
			overview, err := mediaTestCall(t, d, "media.overview", args)
			if err != nil {
				t.Fatal(err)
			}
			sourceHash := sha256.Sum256(input.Bytes())
			if overview.Source.Version != hex.EncodeToString(sourceHash[:]) || len(overview.Content) != 1 || !overview.HasVideo || overview.HasAudio || overview.DurationMs != 0 {
				t.Fatalf("invalid overview metadata: %+v", overview.Source)
			}
			args.ExpectedVersion = overview.Source.Version
			args.Mode = "frames"
			inspected, err := mediaTestCall(t, d, "media.inspect", args)
			if err != nil || len(inspected.Content) != 1 {
				t.Fatalf("inspect failed: %v", err)
			}
			part := inspected.Content[0]
			data, err := base64.StdEncoding.DecodeString(part.Data)
			if err != nil {
				t.Fatal(err)
			}
			config, _, err := image.DecodeConfig(bytes.NewReader(data))
			hash := sha256.Sum256(data)
			if err != nil || config.Width != 800 || config.Height != 400 || part.SHA256 != hex.EncodeToString(hash[:]) || part.Source != inspected.Source {
				t.Fatalf("invalid decoded preview: %+v %v", config, err)
			}
			args.ExpectedVersion = "changed"
			if _, err := mediaTestCall(t, d, "media.inspect", args); AsError(err).Reason != "stale_media_version" {
				t.Fatalf("lost version check: %v", err)
			}
			args.ExpectedVersion = overview.Source.Version
			args.EndMs = 1000
			if _, err := mediaTestCall(t, d, "media.inspect", args); AsError(err).Reason != "invalid_media_interval" {
				t.Fatalf("accepted image interval: %v", err)
			}
		})
	}
}

func TestStillImageReferenceRejectsCorruptBytes(t *testing.T) {
	d := &mediaDomain{owner: "owner", mimeType: "image/png", data: []byte("\x89PNG\r\n\x1a\ncorrupt")}
	if _, err := mediaTestCall(t, d, "media.overview", mediaArgs{AssetID: "asset"}); AsError(err).Reason != "media_image_invalid" {
		t.Fatalf("corrupt image result: %v", err)
	}
}
