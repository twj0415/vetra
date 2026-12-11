package generation

import (
	"errors"
	"strings"
)

type ReferenceMediaReader func(kind string, media Media) (data []byte, mime string, skip bool, err error)

type ReferenceMediaGroup struct {
	kind  string
	items []Media
}

func ReferenceMediaGroups(input *Input) []ReferenceMediaGroup {
	return []ReferenceMediaGroup{
		{"image", input.ReferenceImages},
		{"video", input.ReferenceVideos},
		{"audio", input.ReferenceAudios},
	}
}

func SkipReferenceMedia(media Media) bool {
	value := strings.TrimSpace(media.URL)
	if strings.HasPrefix(value, "asset://") {
		return true
	}
	return IsPublicMediaURL(value)
}

func ReadInlineReferenceMedia(_ string, media Media) ([]byte, string, bool, error) {
	if SkipReferenceMedia(media) {
		return nil, "", true, nil
	}
	if raw := firstNonEmpty(media.DataURL, media.URL); strings.HasPrefix(strings.TrimSpace(raw), "data:") {
		mimeType, data, err := DecodeProviderDataURL(raw)
		if err != nil {
			return nil, "", false, err
		}
		return data, firstNonEmpty(media.MimeType, mimeType), false, nil
	}
	if strings.HasPrefix(media.StorageKey, "resource:") {
		return nil, "", false, errors.New("参考素材未能读取，请重新提交")
	}
	return nil, "", true, nil
}
