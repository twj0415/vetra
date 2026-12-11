package handler

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"infinite-canvas/backend/internal/assistantturns"
	"strings"
)

func assistantBusinessScope(canvasID string, scope assistantturns.BusinessScope) (assistantturns.BusinessScope, error) {
	if scope.Kind == "" {
		scope = assistantturns.BusinessScope{Kind: "canvas", ID: strings.TrimSpace(canvasID)}
	}
	if !scope.Valid() || (canvasID != "" && (scope.Kind != "canvas" || scope.ID != canvasID)) {
		return scope, errors.New("助手业务范围无效")
	}
	return scope, nil
}

func assistantRequestIdentity(userID string, scope assistantturns.BusinessScope, clientID string, body []byte) (string, string, error) {
	if clientID == "" {
		return newTurnID(), "", nil
	}
	if len(clientID) > 80 || strings.TrimSpace(clientID) != clientID {
		return "", "", errors.New("请求标识无效")
	}
	var value map[string]any
	if err := json.Unmarshal(body, &value); err != nil {
		return "", "", err
	}
	delete(value, "clientRequestId")
	delete(value, "sessionId")
	canonical, err := json.Marshal(value)
	if err != nil {
		return "", "", err
	}
	inputHash := sha256.Sum256(canonical)
	identity, _ := json.Marshal([]string{userID, scope.Kind, scope.ID, clientID})
	key := sha256.Sum256(identity)
	return hex.EncodeToString(key[:]), hex.EncodeToString(inputHash[:]), nil
}
