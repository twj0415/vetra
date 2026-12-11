package generation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"infinite-canvas/backend/internal/structured"
)

type StructuredProtocolEvent struct {
	Contract       string `json:"contract,omitempty"`
	ConfiguredMode string `json:"configuredMode"`
	EffectiveMode  string `json:"effectiveMode"`
	Attempt        int    `json:"attempt"`
	Stage          string `json:"stage"`
	Parameter      string `json:"parameter,omitempty"`
	HTTPStatus     int    `json:"httpStatus,omitempty"`
	Code           string `json:"code,omitempty"`
}

type structuredProtocolObserver interface {
	StructuredProtocol(context.Context, StructuredProtocolEvent) error
}

func reportStructuredProtocol(ctx context.Context, event StructuredProtocolEvent) error {
	runtime, _ := RuntimeFromContext(ctx)
	if observer, ok := runtime.Receipts.(structuredProtocolObserver); ok {
		return observer.StructuredProtocol(ctx, event)
	}
	return nil
}

func textToolMode(config Config) (string, error) {
	mode := "strict"
	if config.CapabilityConfig != nil && config.CapabilityConfig.Text != nil && config.CapabilityConfig.Text.ToolParameterMode != "" {
		mode = config.CapabilityConfig.Text.ToolParameterMode
	}
	if mode != "strict" && mode != "compatible" {
		return "", errors.New("工具参数模式配置无效，请重新保存文本模型设置")
	}
	return mode, nil
}

func guardUnknownWireStrictTool(input Input) error {
	if input.AgentRequests == nil || input.AgentRequests.Canonical == nil {
		return nil
	}
	for _, tool := range input.AgentRequests.Canonical.Tools {
		function, ok := tool["function"].(map[string]any)
		if !ok || function["strict"] != true {
			continue
		}
		mode, err := textToolMode(input.Config)
		if err != nil {
			return err
		}
		if mode == "strict" {
			return errors.New("当前声明式 Agent 协议未确认支持严格工具参数，请为此文本模型显式选择兼容模式并保留本地结果校验，或切换支持严格工具参数的协议")
		}
		break
	}
	return nil
}

func compatibleCanonicalAgentRequest(source *CanonicalAgentRequest) *CanonicalAgentRequest {
	canonical := *source
	canonical.Tools = make([]map[string]any, len(source.Tools))
	for i, tool := range source.Tools {
		copy := CloneStringAnyMap(tool)
		if definition, ok := tool["function"].(map[string]any); ok {
			function := CloneStringAnyMap(definition)
			delete(function, "strict")
			copy["function"] = function
		}
		canonical.Tools[i] = copy
	}
	return &canonical
}

func outputContract(input Input) string {
	if id := metadataString(input.Metadata, "outputContract"); id != "" {
		return id
	}
	return structured.ContractForOperation(metadataString(input.Metadata, "promptTemplateOperation"))
}

func validateStructuredBusiness(id string, value map[string]any) error {
	if id == "character-breakdown/v1" {
		if items, _ := value["characters"].([]any); len(items) == 0 {
			return errors.New("角色卡提取结果没有识别到任何角色")
		}
	}
	if id == "skill-draft/v1" {
		for _, key := range []string{"skillName", "description", "instruction"} {
			if strings.TrimSpace(stringField(value, key)) == "" {
				return fmt.Errorf("技能草稿 %s 不能为空", key)
			}
		}
	}
	return nil
}

func RunStructuredTextTask(ctx context.Context, input Input, contract string) (map[string]any, error) {
	raw, err := structured.Schema(contract)
	if err != nil {
		return nil, err
	}
	var schema map[string]any
	if err := json.Unmarshal(raw, &schema); err != nil {
		return nil, err
	}
	messages := []map[string]any{}
	for _, message := range ValidatedTextHistory(input.TextHistory) {
		messages = append(messages, message)
	}
	content, err := TextChatContent(input)
	if err != nil {
		return nil, err
	}
	messages = append(messages, map[string]any{"role": "user", "content": content})
	const name = "submit_structured_result"
	input.AgentRequests = &AgentToolRequests{Canonical: &CanonicalAgentRequest{
		Messages: messages, SystemPrompt: input.Config.SystemPrompt,
		Tools:      []map[string]any{{"type": "function", "function": map[string]any{"name": name, "description": "提交本次完整的结构化结果；本工具只返回数据，不执行编辑或生成", "parameters": schema, "strict": true}}},
		ToolChoice: map[string]any{"type": "function", "name": name},
	}}
	result, err := RunAgentToolTask(ctx, input)
	if err != nil {
		return nil, err
	}
	calls, _ := result["toolCalls"].([]interface{})
	if len(calls) != 1 {
		return nil, &structured.Error{Code: "structured_tool_result_missing", Contract: contract, Detail: "需要且只能返回一个指定工具结果"}
	}
	call, _ := calls[0].(map[string]any)
	function, _ := call["function"].(map[string]any)
	if stringField(function, "name") != name {
		return nil, &structured.Error{Code: "structured_tool_result_missing", Contract: contract, Detail: "返回了其他工具结果"}
	}
	value, err := structured.Parse(contract, stringField(function, "arguments"))
	if err != nil {
		return nil, err
	}
	encoded, _ := json.Marshal(value)
	result["text"] = string(encoded)
	delete(result, "toolCalls")
	result["outputContract"] = contract
	return result, nil
}

// Only structured HTTP evidence may authorize another model request.
func refusedToolParameter(err error, parameter string) bool {
	var failure HTTPError
	if !errors.As(err, &failure) || (failure.StatusCode != 400 && failure.StatusCode != 422) || len(failure.Body) > 16384 {
		return false
	}
	var payload struct {
		Error struct {
			Code      string `json:"code"`
			Type      string `json:"type"`
			Param     string `json:"param"`
			Parameter string `json:"parameter"`
			Message   string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal([]byte(failure.Body), &payload) != nil {
		return false
	}
	normalize := func(value string) string {
		return strings.ToLower(strings.NewReplacer("[", ".", "]", "", "'", "", "\"", "", " ", "").Replace(value))
	}
	e := payload.Error
	code := strings.ToLower(firstNonEmpty(e.Code, e.Type))
	if strings.Contains(code, "schema") || strings.Contains(strings.ToLower(payload.Error.Message), "schema") {
		return false
	}
	param := firstNonEmpty(e.Param, e.Parameter)
	leaf := parameter[strings.LastIndex(parameter, ".")+1:]
	rejected := regexp.MustCompile(`^(unsupported_parameter|unknown_parameter|unrecognized_parameter|unexpected_parameter|extra_forbidden)$`)
	if param != "" && (normalize(param) == normalize(parameter) || normalize(param) == leaf) && rejected.MatchString(code) {
		return true
	}
	if param != "" && normalize(param) != normalize(parameter) && normalize(param) != leaf {
		return false
	}
	message := strings.TrimSpace(e.Message)
	if len(message) > 2048 {
		return false
	}
	target := regexp.QuoteMeta(parameter)
	targetDot := regexp.QuoteMeta(normalize(parameter))
	path := regexp.MustCompile("(?i)^(?:unknown|unrecognized|unsupported|unexpected)\\s+(?:parameter|argument|field)\\s*[:=]?\\s*[\"']?(?:" + target + "|" + targetDot + ")[\"'.,;\\s]*$")
	plain := regexp.MustCompile("(?i)^(?:(?:unknown|unrecognized|unsupported|unexpected)\\s+(?:parameter|argument|field)\\s*[:=]?\\s*[\"']?" + regexp.QuoteMeta(leaf) + "[\"']?[.!]?|[\"']?" + regexp.QuoteMeta(leaf) + "[\"']?\\s+(?:parameter\\s+)?(?:is\\s+)?(?:not supported|unsupported)[.!]?)$")
	return path.MatchString(message) || plain.MatchString(message)
}

func cloneToolRequestBody(body map[string]any) (map[string]any, error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("工具请求复制失败：%w", err)
	}
	var cloned map[string]any
	if err := json.Unmarshal(encoded, &cloned); err != nil {
		return nil, fmt.Errorf("工具请求复制失败：%w", err)
	}
	return cloned, nil
}

func modelToolRequest(ctx context.Context, input Input, body map[string]any, protocol string, send func(context.Context, map[string]any) (map[string]any, error)) (map[string]any, error) {
	mode, err := textToolMode(input.Config)
	if err != nil {
		return nil, err
	}
	// A provider adapter may retain this map; never mutate the source or
	// the saved canonical tools when choosing a parameter mode.
	body, err = cloneToolRequestBody(body)
	if err != nil {
		return nil, err
	}
	tools, _ := body["tools"].([]interface{})
	parameters := []string{}
	for i, value := range tools {
		tool, _ := value.(map[string]any)
		definition := tool
		prefix := fmt.Sprintf("tools[%d].", i)
		if protocol == "chat-completion" {
			definition, _ = tool["function"].(map[string]any)
			prefix += "function."
		}
		if mode == "compatible" {
			delete(definition, "strict")
		} else if definition["strict"] == true {
			parameters = append(parameters, prefix+"strict")
		}
	}
	event := StructuredProtocolEvent{Contract: outputContract(input), ConfiguredMode: mode, EffectiveMode: mode, Attempt: 1, Stage: "request"}
	if err := reportStructuredProtocol(ctx, event); err != nil {
		return nil, err
	}
	result, err := send(WithRequestKind(ctx, "structured_"+mode+"_1"), body)
	if err == nil {
		event.Stage = "received"
		if logErr := reportStructuredProtocol(ctx, event); logErr != nil {
			return nil, logErr
		}
		return result, nil
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	rejectedParameter := ""
	for _, p := range parameters {
		if refusedToolParameter(err, p) {
			rejectedParameter = p
			break
		}
	}
	if rejectedParameter == "" {
		event.Stage = "failed"
		_ = reportStructuredProtocol(ctx, event)
		return nil, err
	}
	event.EffectiveMode = "compatible"
	event.Attempt = 2
	event.Stage = "upstream_rejected_parameter"
	event.Parameter = rejectedParameter
	if len(parameters) > 1 {
		// A provider may report only the leaf field, which cannot identify the tool index.
		event.Parameter = "strict"
	}
	var upstream HTTPError
	if errors.As(err, &upstream) {
		event.HTTPStatus = upstream.StatusCode
	}
	event.Code = "upstream_rejected_strict"
	if err := reportStructuredProtocol(ctx, event); err != nil {
		return nil, err
	}
	// The first send may retain or mutate its request body; the replay uses a
	// separate JSON object with only the strict fields removed.
	retry, cloneErr := cloneToolRequestBody(body)
	if cloneErr != nil {
		return nil, cloneErr
	}
	for _, v := range retry["tools"].([]interface{}) {
		t, _ := v.(map[string]any)
		if protocol == "chat-completion" {
			t, _ = t["function"].(map[string]any)
		}
		delete(t, "strict")
	}
	result, err = send(WithRequestKind(ctx, "structured_compatible_2"), retry)
	event.Stage = "received"
	if err != nil {
		event.Stage = "failed"
	}
	if logErr := reportStructuredProtocol(ctx, event); logErr != nil && err == nil {
		return nil, logErr
	}
	return result, err
}
