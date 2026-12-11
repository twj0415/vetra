package canvas

import (
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"

	"infinite-canvas/backend/internal/kernel"
)

// CanvasFieldChange uses node and connection IDs in place of array indexes.
// Omitted values represent absence and are distinct from JSON null.
type CanvasFieldChange struct {
	Path   []string        `json:"path"`
	Before json.RawMessage `json:"before,omitempty"`
	After  json.RawMessage `json:"after,omitempty"`
}

type CanvasFieldConflict struct {
	Path            []string
	CurrentRevision int64
}

func (e *CanvasFieldConflict) Error() string {
	return "画布中的同一字段已有更新，修改保留在本地草稿"
}

func applyCanvasFieldChanges(current json.RawMessage, changes []CanvasFieldChange, revision int64) (json.RawMessage, error) {
	var document map[string]any
	if err := json.Unmarshal(current, &document); err != nil {
		return nil, err
	}
	previousDangling := danglingCanvasConnections(document)
	for _, change := range changes {
		if len(change.Path) == 0 || len(change.Path) > 32 || slices.Contains(change.Path, "") || len(change.Before)+len(change.After) == 0 {
			return nil, kernel.BadAuthRequest("画布字段路径或值无效")
		}
		switch change.Path[0] {
		case "id", "revision", "remoteContentHash", "viewport", "createdAt", "updatedAt":
			return nil, kernel.BadAuthRequest("该画布字段不可提交")
		}
		var before, after any
		if len(change.Before) > 0 {
			if err := json.Unmarshal(change.Before, &before); err != nil {
				return nil, kernel.BadAuthRequest("画布字段原值无效")
			}
		}
		if len(change.After) > 0 {
			if err := json.Unmarshal(change.After, &after); err != nil {
				return nil, kernel.BadAuthRequest("画布字段新值无效")
			}
		}
		path := change.Path
		if (path[0] == "nodes" || path[0] == "connections") && len(path) >= 2 {
			applied, err := changeCanvasItem(document, change, before, after)
			if err != nil {
				return nil, err
			}
			if applied {
				continue
			}
		} else if changeCanvasField(document, path, change, before, after) {
			continue
		}
		return nil, &CanvasFieldConflict{Path: path, CurrentRevision: revision}
	}
	for _, edge := range danglingCanvasConnections(document) {
		if !slices.Contains(previousDangling, edge) {
			return nil, &CanvasFieldConflict{Path: []string{"connections", edge.id}, CurrentRevision: revision}
		}
	}
	document["revision"] = revision
	delete(document, "remoteContentHash")
	return json.Marshal(document)
}

type canvasEdge struct {
	id, from, to string
}

func danglingCanvasConnections(document map[string]any) []canvasEdge {
	nodes, _ := document["nodes"].([]any)
	ids := make(map[string]bool, len(nodes))
	for _, value := range nodes {
		node, _ := value.(map[string]any)
		if id, _ := node["id"].(string); id != "" {
			ids[id] = true
		}
	}
	connections, _ := document["connections"].([]any)
	var dangling []canvasEdge
	for _, value := range connections {
		item, _ := value.(map[string]any)
		id, _ := item["id"].(string)
		from, _ := item["fromNodeId"].(string)
		to, _ := item["toNodeId"].(string)
		if id != "" && (!ids[from] || !ids[to]) {
			dangling = append(dangling, canvasEdge{id: id, from: from, to: to})
		}
	}
	return dangling
}

func changeCanvasItem(document map[string]any, change CanvasFieldChange, before, after any) (bool, error) {
	path := change.Path
	value := document[path[0]]
	items, valid := value.([]any)
	if value != nil && !valid {
		return false, nil
	}
	for index, value := range items {
		item, _ := value.(map[string]any)
		if item["id"] != path[1] {
			continue
		}
		if len(path) > 2 {
			if path[2] == "id" {
				return false, kernel.BadAuthRequest("画布对象 ID 不可修改")
			}
			return changeCanvasField(item, path[2:], change, before, after), nil
		}
		if len(change.After) != 0 {
			return len(change.Before) == 0 && reflect.DeepEqual(item, after), nil
		}
		if !reflect.DeepEqual(item, before) {
			return false, nil
		}
		document[path[0]] = slices.Delete(items, index, index+1)
		return true, nil
	}
	if len(path) > 2 || len(change.Before) > 0 && len(change.After) > 0 {
		return false, nil
	}
	if len(change.After) == 0 {
		return true, nil
	}
	item, _ := after.(map[string]any)
	if item["id"] != path[1] {
		return false, kernel.BadAuthRequest(fmt.Sprintf("画布对象 ID 与字段路径不一致（%s）", path[0]))
	}
	document[path[0]] = append(items, item)
	return true, nil
}

func changeCanvasField(target map[string]any, path []string, change CanvasFieldChange, before, after any) bool {
	for _, key := range path[:len(path)-1] {
		parent, ok := target[key].(map[string]any)
		if !ok {
			return false
		}
		target = parent
	}
	key := path[len(path)-1]
	current, present := target[key]
	hadBefore, hasAfter := len(change.Before) > 0, len(change.After) > 0
	// CanvasProjectPayload represents unassigned bindings as empty strings.
	if len(change.Path) == 1 && (key == "projectId" || key == "folderId") && !hadBefore && current == "" {
		current, present = nil, false
	}
	if present == hasAfter && reflect.DeepEqual(current, after) {
		return true
	}
	// Use the editor's read normalization when comparing stored collections.
	isCollection := len(change.Path) == 1 && (key == "nodes" || key == "connections" || key == "chatSessions")
	if isCollection && current == nil {
		if list, ok := before.([]any); ok && len(list) == 0 {
			current, present = before, true
		}
	}
	if isCollection && key == "chatSessions" {
		if sessions, ok := current.([]any); ok {
			normalized := slices.Clone(sessions)
			for i, value := range sessions {
				session, ok := value.(map[string]any)
				if !ok {
					continue
				}
				if _, ok := session["messages"].([]any); !ok {
					sessionWithMessages := maps.Clone(session)
					sessionWithMessages["messages"] = []any{}
					normalized[i] = sessionWithMessages
				}
			}
			current = normalized
		}
	}
	if present != hadBefore || !reflect.DeepEqual(current, before) {
		return false
	}
	if hasAfter {
		target[key] = after
	} else {
		delete(target, key)
	}
	return true
}
