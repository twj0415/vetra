package structured

import (
 _ "embed"
 "encoding/json"
 "fmt"
 "strings"
 "sync"

 "github.com/google/jsonschema-go/jsonschema"
)

//go:embed schemas.json
var catalog []byte

var once sync.Once
var schemas map[string]json.RawMessage
var resolved map[string]*jsonschema.Resolved
var catalogError error

type Error struct { Code, Contract, Detail string }
func (e *Error) Error() string { return fmt.Sprintf("模型结果不符合 %s：%s", e.Contract, e.Detail) }
func (e *Error) Reason() string { return e.Code }

func initialize() {
 once.Do(func() {
  catalogError = json.Unmarshal(catalog, &schemas)
  resolved = make(map[string]*jsonschema.Resolved, len(schemas))
  if catalogError != nil { return }
  for id, raw := range schemas {
   var schema jsonschema.Schema
   if catalogError = json.Unmarshal(raw, &schema); catalogError != nil { return }
   var value *jsonschema.Resolved
   value, catalogError = schema.Resolve(nil)
   if catalogError != nil { return }
   resolved[id] = value
  }
 })
}

func Schema(id string) (json.RawMessage, error) {
 initialize()
 if catalogError != nil { return nil, fmt.Errorf("输出合同配置无效：%w", catalogError) }
 raw, ok := schemas[id]
 if !ok { return nil, &Error{Code: "structured_contract_unknown", Contract: id, Detail: "未知的输出合同"} }
 return append(json.RawMessage(nil), raw...), nil
}

func MustSchemaText(id string) string {
 raw, err := Schema(id)
 if err != nil { panic(err) }
 return string(raw)
}

// Parse accepts one complete value, optionally enclosed in a single code fence.
// It never extracts an inner fragment from a broken or unrelated response.
func Parse(id, text string) (map[string]any, error) {
 if _, err := Schema(id); err != nil { return nil, err }
 text = strings.TrimSpace(text)
 if strings.HasPrefix(text, "```") {
  first := strings.IndexByte(text, '\n')
  if first >= 0 && (strings.TrimSpace(text[:first]) == "```json" || strings.TrimSpace(text[:first]) == "```") && strings.HasSuffix(text, "```") {
   text = strings.TrimSpace(text[first+1:len(text)-3])
  }
 }
 var value map[string]any
 if text == "" { return nil, &Error{"structured_result_missing", id, "没有返回结果"} }
 if err := json.Unmarshal([]byte(text), &value); err != nil || value == nil { return nil, &Error{"structured_result_invalid_json", id, "需要完整 JSON 对象，不能包含解释文字、多个结果或截断内容"} }
 if err := Validate(id, value); err != nil { return nil, err }
 return value, nil
}

func Validate(id string, value any) error {
 if _, err := Schema(id); err != nil { return err }
 if err := resolved[id].Validate(value); err != nil {
  // Validator errors can include supplied values; only expose the contract.
  return &Error{"structured_result_schema_invalid", id, "字段缺失、类型、枚举或取值范围不符合约定"}
 }
 return nil
}

func ContractForOperation(operation string) string {
 switch operation {
 case "storyboard_plan", "storyboard_repair": return "storyboard-plan/v3"
 case "character_extract": return "character-breakdown/v1"
 case "chapter_assets_extract": return "chapter-assets/v1"
 case "skill_draft": return "skill-draft/v1"
 default: return ""
 }
}
