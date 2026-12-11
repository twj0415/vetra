package generation

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

type referenceLinkIssues struct {
	labels  []string
	entries []map[string]any
}

func (issues *referenceLinkIssues) add(label, kind string, index int, mask *bool) {
	entry := map[string]any{"kind": kind, "index": index}
	if mask != nil {
		entry["mask"] = *mask
	}
	issues.entries = append(issues.entries, entry)
	issues.labels = append(issues.labels, fmt.Sprintf("%s %d", label, index+1))
}

func (issues referenceLinkIssues) result(prefix, suffix string) error {
	if len(issues.entries) == 0 {
		return nil
	}
	return &kernel.AppError{
		Status:  400,
		Code:    400,
		Reason:  "reference_media_requires_url",
		Details: map[string]any{"requiredReferences": issues.entries},
		Message: prefix + strings.Join(issues.labels, "、") + suffix,
	}
}

// ValidateMediaTransport checks whether reference inputs can be prepared without loading their contents.
func ValidateMediaTransport(ctx context.Context, input Input) error {
	for kind, mode := range input.Config.ReferenceMediaTransport {
		if slices.Contains([]string{"image", "video", "audio"}, kind) &&
			slices.Contains([]string{"", "auto", "inline", "url", "link"}, mode) {
			continue
		}
		return invalidReferenceTransport("参考素材传输方式无效，请重新选择")
	}

	policy := MediaHydrationPolicyFor(ctx, input)
	runtime, _ := RuntimeFromContext(ctx)
	storageAvailable := referenceStorageCheck(runtime)
	bytePlusVideos := isBytePlusVideoInput(input)
	if bytePlusVideos {
		videoPolicy := mediaPolicyForKind(ctx, input, "video", policy)
		if err := checkBytePlusVideoReferences(input, videoPolicy.ManualURL, storageAvailable); err != nil {
			return err
		}
	}

	var issues referenceLinkIssues
	check := func(kind, label string, media []Media, mask bool) error {
		policyKind := kind
		if mask {
			policyKind = "mask"
		}
		linkPolicy := mediaPolicyForKind(ctx, input, policyKind, policy)
		if !linkPolicy.RequireURL || linkPolicy.KeepLocal {
			return nil
		}
		for index, item := range media {
			if !strings.HasPrefix(item.StorageKey, "resource:") {
				if address := referenceAddress(item.URL); address != nil && address.Scheme == "https" {
					continue
				}
			} else {
				if runtime.Resources != nil && !runtime.Resources.LocalMode() {
					continue
				}
				if !linkPolicy.ManualURL {
					canPublish, err := storageAvailable()
					if err != nil {
						return err
					}
					if canPublish {
						continue
					}
				}
			}
			issues.add(label, kind, index, &mask)
		}
		return nil
	}
	if err := check("image", "参考图片", input.ReferenceImages, false); err != nil {
		return err
	}
	if !bytePlusVideos {
		if err := check("video", "参考视频", input.ReferenceVideos, false); err != nil {
			return err
		}
	}
	if err := check("audio", "参考音频", input.ReferenceAudios, false); err != nil {
		return err
	}
	if input.Mask != nil {
		if err := check("image", "遮罩", []Media{*input.Mask}, true); err != nil {
			return err
		}
	}
	return issues.result("当前渠道需要在线素材链接：", "无法直接读取。请替换为可访问的 HTTPS 链接，或切换支持本地素材的渠道")
}

func invalidReferenceTransport(message string) error {
	return &kernel.AppError{Status: 400, Code: 400, Reason: "invalid_reference_transport", Message: message}
}

func referenceStorageCheck(runtime Runtime) func() (bool, error) {
	return sync.OnceValues(func() (bool, error) {
		if runtime.ReferenceStorage == nil {
			return false, nil
		}
		enabled, err := runtime.ReferenceStorage.Enabled()
		if err != nil {
			return false, kernel.WrapAppError(500, "参考素材对象存储配置无法读取，请检查存储设置", err)
		}
		return enabled, nil
	})
}

func referenceAddress(raw string) *url.URL {
	address, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || address.Hostname() == "" || address.User != nil {
		return nil
	}
	return address
}

func isBytePlusVideoInput(input Input) bool {
	if model.IsVolcengineArkVideoProtocol(model.ChannelInterfaceType(input.Config.InterfaceType)) {
		endpoint, err := url.Parse(strings.TrimSpace(input.Config.BaseURL))
		return err == nil && strings.EqualFold(endpoint.Hostname(), "ark.ap-southeast.bytepluses.com")
	}
	return false
}

func checkBytePlusVideoReferences(input Input, manualLink bool, storageAvailable func() (bool, error)) error {
	if len(input.ReferenceVideos) == 0 {
		return nil
	}
	if input.Config.ChannelID == "" && input.Config.ReferenceMediaTransport["video"] == "inline" {
		return invalidReferenceTransport("BytePlus 参考视频不支持直接传素材，请将视频传输方式改为自动、对象存储或在线链接")
	}

	var issues referenceLinkIssues
	for index, video := range input.ReferenceVideos {
		acceptable := false
		switch {
		case !strings.HasPrefix(video.StorageKey, "resource:"):
			if address := referenceAddress(video.URL); address != nil {
				acceptable = address.Scheme == "https" || isBytePlusAssetAddress(address)
			}
		case !manualLink:
			var err error
			acceptable, err = storageAvailable()
			if err != nil {
				return err
			}
		}
		if !acceptable {
			issues.add("参考视频", "video", index, nil)
		}
	}
	return issues.result("BytePlus 无法直接读取本地参考视频：", "。请改用可公开访问的 HTTPS 视频链接或 BytePlus 素材 ID（asset://），或切换支持本地视频的渠道。图片和音频可以继续使用本地文件")
}

func isBytePlusAssetAddress(address *url.URL) bool {
	return address.Scheme == "asset" && address.Path == "" && address.RawQuery == "" && address.Fragment == ""
}
