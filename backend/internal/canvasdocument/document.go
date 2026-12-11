package canvasdocument

import (
	"encoding/json"
	"infinite-canvas/backend/internal/kernel"
	"strings"
)

// Nodes validates the shared canvas structure before writes or task targeting.
func Nodes(raw []byte) (map[string]map[string]any, error) {
	doc := map[string]any{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &doc); err != nil {
			return nil, err
		}
	}
	if doc == nil {
		return nil, kernel.BadAuthRequest("画布必须是对象")
	}
	list, ok := doc["nodes"].([]any)
	if !ok && doc["nodes"] != nil {
		return nil, kernel.BadAuthRequest("节点列表无效")
	}
	result := map[string]map[string]any{}
	for _, value := range list {
		node, ok := value.(map[string]any)
		if !ok {
			return nil, kernel.BadAuthRequest("节点必须是对象")
		}
		id, _ := node["id"].(string)
		if strings.TrimSpace(id) == "" || result[id] != nil {
			return nil, kernel.BadAuthRequest("节点标识缺失或重复")
		}
		result[id] = node
	}
	return result, nil
}

func Validate(before, after []byte) error {
	old, err := Nodes(before)
	if err != nil {
		return err
	}
	next, err := Nodes(after)
	if err != nil {
		return err
	}
	for id, node := range next {
		if old[id] != nil {
			continue
		}
		kind, _ := node["type"].(string)
		meta, _ := node["metadata"].(map[string]any)
		if err := ValidateNodeCreation(kind, meta); err != nil {
			return err
		}
	}
	return nil
}

func ValidateNodeCreation(kind string, meta map[string]any) error {
	if kind == "script" || kind == "media-conversion" {
		return unavailable("此节点的新建功能仍在开发中")
	}
	if kind == "frame" && meta["folder"] == nil && meta["workflowKind"] != "reference_set" && meta["workflowKind"] != "storyboard" {
		return unavailable("逐帧拉片仍在开发中，请使用文件夹、引用组或分镜组")
	}
	return nil
}

func unavailable(message string) error {
	return &kernel.AppError{Status: 403, Code: 403, Reason: "node_creation_unavailable", Message: message}
}
