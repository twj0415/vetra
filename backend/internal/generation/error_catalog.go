package generation

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

// error_catalog.json 是生成失败的唯一字典：分类文案、卡片短原因、重试策略、
// 供应商错误码和正文关键词。前端 web/src/lib/generation-error.ts 直接 import
// 同一文件；新增错误码或说法只改 JSON。
//
//go:embed error_catalog.json
var errorCatalogJSON []byte

// maxShortRunes 是画布占位卡片能放下的短原因长度。
const maxShortRunes = 8

type catalogEntry struct {
	Category    FailureCategory `json:"category"`
	Short       string          `json:"short"`
	Reason      string          `json:"reason"`
	Action      string          `json:"action"`
	Retryable   bool            `json:"retryable"`
	AutoRetry   bool            `json:"autoRetry"`
	Rejected    bool            `json:"rejected"`
	Preparation bool            `json:"preparation"`
	// Generic 表示网关的通用包装码：本身不说明原因，继续按上游原话判断。
	Generic bool `json:"generic"`
}

type catalogKeyword struct {
	Category FailureCategory `json:"category"`
	Any      []string        `json:"any"`
}

type errorCatalogData struct {
	Categories map[FailureCategory]catalogEntry `json:"categories"`
	Fallback   catalogEntry                     `json:"fallback"`
	Codes      map[string]catalogEntry          `json:"codes"`
	Keywords   []catalogKeyword                 `json:"keywords"`
}

var errorCatalog = loadErrorCatalog(errorCatalogJSON)

var (
	categoryCopies             = map[FailureCategory]categoryCopy{}
	providerCodeCategories     = map[string]FailureCategory{}
	referencePreparationCopies = map[string]struct{ reason, action string }{}
)

func init() {
	for category, entry := range errorCatalog.Categories {
		categoryCopies[category] = categoryCopy{Reason: entry.Reason, Action: entry.Action}
	}
	for code, entry := range errorCatalog.Codes {
		if entry.Generic {
			continue
		}
		providerCodeCategories[code] = entry.Category
		if entry.Preparation {
			referencePreparationCopies[code] = struct{ reason, action string }{entry.Reason, entry.Action}
		}
	}
}

func loadErrorCatalog(data []byte) errorCatalogData {
	var catalog errorCatalogData
	if err := json.Unmarshal(data, &catalog); err != nil {
		panic(fmt.Sprintf("error_catalog.json: %v", err))
	}
	if err := catalog.validate(); err != nil {
		panic(fmt.Sprintf("error_catalog.json: %v", err))
	}
	for i := range catalog.Keywords {
		for j, phrase := range catalog.Keywords[i].Any {
			catalog.Keywords[i].Any[j] = strings.ToLower(phrase)
		}
	}
	return catalog
}

func (c errorCatalogData) validate() error {
	if _, ok := c.Categories[CategoryUnknown]; !ok {
		return fmt.Errorf("missing category %q", CategoryUnknown)
	}
	for category, entry := range c.Categories {
		if entry.Reason == "" || entry.Short == "" {
			return fmt.Errorf("category %q needs short and reason", category)
		}
		if err := validShort(string(category), entry.Short); err != nil {
			return err
		}
	}
	if c.Fallback.Short == "" || c.Fallback.Reason == "" || c.Fallback.Action == "" {
		return fmt.Errorf("fallback needs short, reason and action")
	}
	if err := validShort("fallback", c.Fallback.Short); err != nil {
		return err
	}
	for code, entry := range c.Codes {
		if code != normalizeCode(code) {
			return fmt.Errorf("code %q must be normalized as %q", code, normalizeCode(code))
		}
		if entry.Generic {
			if entry.Category != "" || entry.Reason != "" || entry.Short != "" {
				return fmt.Errorf("generic code %q must not declare category or copy", code)
			}
			continue
		}
		if _, ok := c.Categories[entry.Category]; !ok {
			return fmt.Errorf("code %q uses unknown category %q", code, entry.Category)
		}
		if (entry.Reason == "") != (entry.Action == "") {
			return fmt.Errorf("code %q must define reason and action together", code)
		}
		if entry.Preparation && entry.Reason == "" {
			return fmt.Errorf("preparation code %q needs reason and action", code)
		}
		if err := validShort(code, entry.Short); err != nil {
			return err
		}
	}
	for _, keyword := range c.Keywords {
		if _, ok := c.Categories[keyword.Category]; !ok || len(keyword.Any) == 0 {
			return fmt.Errorf("keyword group uses unknown category %q or has no phrases", keyword.Category)
		}
		for _, phrase := range keyword.Any {
			if strings.TrimSpace(phrase) == "" {
				return fmt.Errorf("keyword group %q has an empty phrase", keyword.Category)
			}
		}
	}
	return nil
}

func validShort(name, short string) error {
	if utf8.RuneCountInString(short) > maxShortRunes {
		return fmt.Errorf("%q short %q exceeds %d characters", name, short, maxShortRunes)
	}
	return nil
}

func catalogCode(code string) (catalogEntry, bool) {
	entry, ok := errorCatalog.Codes[normalizeCode(code)]
	return entry, ok
}

func catalogGenericCode(code string) bool {
	entry, ok := catalogCode(code)
	return ok && entry.Generic
}

// keywordCategory 按字典里的普通文字匹配上游原话（不区分大小写）。前端用同一
// 规则，两端结果一致；先声明的分组优先，所以“生成结果”要排在“输入”前面。
func keywordCategory(message string) (FailureCategory, bool) {
	text := strings.ToLower(message)
	if strings.TrimSpace(text) == "" {
		return "", false
	}
	for _, keyword := range errorCatalog.Keywords {
		for _, phrase := range keyword.Any {
			if strings.Contains(text, phrase) {
				return keyword.Category, true
			}
		}
	}
	return "", false
}

// codeCopy 返回错误码专属文案。准备失败文案代表“本地确认未提交”，只能由
// 类型化的本地错误给出，供应商响应携带同名代码时不能借用。
func codeCopy(code string, category FailureCategory) (categoryCopy, bool) {
	entry, ok := catalogCode(code)
	if !ok || entry.Reason == "" || entry.Preparation || entry.Category != category {
		return categoryCopy{}, false
	}
	return categoryCopy{Reason: entry.Reason, Action: entry.Action}, true
}

// rejectionFallback 用于只能凭 HTTP 400/409/422 判断的拒绝：状态码不能证明
// 是参数错误，给中性说明，让用户看上游原话。
func rejectionFallback(failure *Failure) {
	failure.Reason, failure.Action = errorCatalog.Fallback.Reason, errorCatalog.Fallback.Action
}
