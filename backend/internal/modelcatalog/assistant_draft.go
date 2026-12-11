package modelcatalog

import (
	"errors"
	"fmt"
	"strings"
)

// ImageDraftOptions 是助手写入图片节点草稿的参数；空字符串或 0 表示本次未提交。
type ImageDraftOptions struct {
	Size                  string
	Quality               string
	TransparentBackground string
	Count                 int
}

// ValidateImageDraftOptions 在写草稿前按模型能力拒绝不支持的参数，规则与 validateImageTask 对齐。
// 错误信息带可选值，供助手自行改正；生成时的任务校验仍是最终防线。
func ValidateImageDraftOptions(profile *ImageCapabilityConfig, options ImageDraftOptions) error {
	if profile == nil {
		return nil
	}
	if options.TransparentBackground == "true" && !profile.TransparentBackground.Supported {
		return errors.New("当前模型不支持透明背景，transparentBackground 只能为 false")
	}
	// count 是总张数，画布按单张请求拆分发出，因此不受 maxOutputs 限制；固定批量模型一次返回固定张数。
	if options.Count > 0 && profile.FixedOutputs > 0 && options.Count != profile.FixedOutputs {
		return fmt.Errorf("当前模型每次固定生成 %d 张，count 只能为 %d", profile.FixedOutputs, profile.FixedOutputs)
	}
	// auto 表示沿用模型默认尺寸，任何模型都接受。
	if size := strings.TrimSpace(options.Size); size != "" && !strings.EqualFold(size, "auto") {
		if profile.Size.Parameter == "none" || (!profile.Size.AllowCustom && len(profile.Size.Values) == 0) {
			return errors.New("当前模型不支持设置尺寸，请不要提交 size")
		}
		if !profile.Size.AllowCustom && !containsCapabilityString(profile.Size.Values, size) {
			return fmt.Errorf("当前模型不支持尺寸 %s，可选：%s", size, strings.Join(profile.Size.Values, "、"))
		}
	}
	quality := strings.TrimSpace(options.Quality)
	if quality == "" || strings.EqualFold(quality, "auto") || strings.EqualFold(quality, "any") {
		return nil
	}
	if !profile.Quality.Supported {
		// 不发送 quality 的比例协议仍用 1k/2k/4k 选择分辨率预设，见前端 normalizeImageValue。
		if containsCapabilityString([]string{"1k", "2k", "4k"}, quality) {
			return nil
		}
		return errors.New("当前模型不支持质量参数，请不要提交 quality")
	}
	if !containsCapabilityString(profile.Quality.Values, quality) {
		return fmt.Errorf("当前模型不支持质量 %s，可选：%s", quality, strings.Join(profile.Quality.Values, "、"))
	}
	return nil
}
