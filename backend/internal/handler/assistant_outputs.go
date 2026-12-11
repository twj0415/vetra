package handler

import (
	"encoding/json"
	"strings"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/skills"
)

// Always replace the host field, including cancelled/error terminals. A model
// or host-provided task ID is never a source of playback authority.
func assistantOutputsLine(line []byte, svc *app.Service, userID, canvasID, turnID string) []byte {
	var event map[string]any
	if json.Unmarshal(line, &event) != nil || event["type"] != "turn_end" {
		return line
	}
	outputs := []app.AssistantOutput{}
	var pins []skills.Pin
	delete(event, "failureSummary")
	if event["turnId"] == turnID {
		attachAssistantFailureSummary(event, svc, userID, turnID)
		if verified, err := svc.AssistantTurnOutputs(userID, canvasID, turnID); err == nil {
			outputs = verified
		}
		if state, err := svc.ReadAssistantTurnHistoryState(userID, canvasID, turnID); err == nil && state != nil {
			pins = state.SkillPins
		}
	}
	event["outputs"] = outputs
	labelAssistantSkills(event, pins, installedSkillLabels(svc, userID))
	raw, err := json.Marshal(event)
	if err != nil {
		return line
	}
	return append(raw, '\n')
}

func attachAssistantFailureSummary(event map[string]any, svc *app.Service, userID, turnID string) {
	delete(event, "failureSummary")
	errorText, ok := event["error"].(string)
	if !ok || strings.TrimSpace(errorText) == "" || event["cancelled"] == true {
		return
	}
	switch event["errorReason"] {
	case "model_error", "provider_error", "model_request_failed", "model_output_stalled", "turn_timeout":
	default:
		return
	}
	summary, err := svc.AssistantTurnFailureSummary(userID, turnID)
	if err == nil && summary != nil {
		event["failureSummary"] = summary
	}
}
