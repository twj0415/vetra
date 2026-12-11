package generation

import (
	"encoding/json"
	"fmt"
	"strings"
)

func FailureDetails(payload map[string]any) (string, string) {
	candidates := make([]map[string]any, 0, 3)
	for _, key := range []string{"error", "data"} {
		if nested, ok := payload[key].(map[string]any); ok {
			candidates = append(candidates, nested)
		}
	}
	candidates = append(candidates, payload)
	code := ""
	message := ""
	for _, candidate := range candidates {
		if code == "" {
			code = normalizedUpstreamErrorCode(candidate["code"])
		}
		if message == "" {
			message = strings.TrimSpace(stringMapField(candidate, "message"))
			if message == "" {
				message = strings.TrimSpace(stringMapField(candidate, "msg"))
			}
		}
	}
	return code, truncateRunes(message, 500)
}

func ResponseBusinessFailure(responseBody []byte) (string, string, bool) {
	if len(responseBody) == 0 {
		return "", "", false
	}
	var payload map[string]any
	if json.Unmarshal(responseBody, &payload) != nil {
		return "", "", false
	}
	return PayloadBusinessFailure(payload)
}

func PayloadBusinessFailure(payload map[string]any) (string, string, bool) {
	if code, message, ok := miniMaxBaseRespFailure(payload); ok {
		return code, message, true
	}
	if message, ok := payload["error"].(string); ok && strings.TrimSpace(message) != "" {
		return normalizedUpstreamErrorCode(payload["code"]), message, true
	}
	if errorValue, ok := payload["error"].(map[string]any); ok {
		code, message := FailureDetails(map[string]any{"error": errorValue})
		if code != "" || message != "" {
			return code, message, true
		}
	}
	if success, ok := payload["success"].(bool); ok && !success {
		code, message := FailureDetails(payload)
		return code, message, true
	}
	if !businessCodeFailed(payload["code"]) {
		return "", "", false
	}
	code, message := FailureDetails(payload)
	return code, message, true
}

// MiniMax 把业务错误放在 base_resp.status_code / status_msg，HTTP 仍是 200。
// 数字码各家含义不同，加上 "minimax:" 前缀后再进全局错误字典，避免撞号。
func miniMaxBaseRespFailure(payload map[string]any) (string, string, bool) {
	baseResp, ok := payload["base_resp"].(map[string]any)
	if !ok {
		return "", "", false
	}
	code := normalizedUpstreamErrorCode(baseResp["status_code"])
	if code == "" {
		return "", "", false
	}
	return "minimax:" + code, truncateRunes(strings.TrimSpace(stringMapField(baseResp, "status_msg")), 500), true
}

func businessCodeFailed(value any) bool {
	code := strings.ToLower(strings.TrimSpace(fmt.Sprint(value)))
	switch code {
	case "", "0", "200", "success", "succeeded", "ok", "<nil>":
		return false
	default:
		return true
	}
}

func normalizedUpstreamErrorCode(value any) string {
	var code string
	switch current := value.(type) {
	case string:
		code = current
	case fmt.Stringer:
		code = current.String()
	case float64:
		if current != 0 {
			code = fmt.Sprintf("%g", current)
		}
	case int:
		if current != 0 {
			code = fmt.Sprintf("%d", current)
		}
	case int64:
		if current != 0 {
			code = fmt.Sprintf("%d", current)
		}
	}
	code = strings.TrimSpace(code)
	if code == "0" {
		return ""
	}
	return truncateRunes(code, 80)
}

func stringMapField(payload map[string]any, key string) string {
	value, ok := payload[key]
	if !ok || value == nil {
		return ""
	}
	text, ok := value.(string)
	if !ok {
		return ""
	}
	return text
}
