package operations_test

import (
	"encoding/json"
	"reflect"
	"testing"

	"infinite-canvas/backend/internal/agentops"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestDocumentFieldCommitAndAssistantConfigureInterleave(t *testing.T) {
	for _, first := range []string{"editor", "assistant"} {
		t.Run(first, func(t *testing.T) {
			h := newHarness(t)
			read, err := h.execute(t, h.assistant(), "canvas.get", "", map[string]any{"canvasId": h.canvasID})
			if err != nil {
				t.Fatal(err)
			}
			baselines := read.Result.(map[string]any)["nodeFieldBaselines"].(map[string]any)["n1"].(map[string]any)
			revision := h.revisionNow(t)
			drag := map[string]any{
				"canvasId": h.canvasID, "expectedRevision": revision,
				"changes": []map[string]any{{"path": []string{"nodes", "n1", "position", "x"}, "before": 1, "after": 45}},
			}
			configure := map[string]any{
				"canvasId": h.canvasID, "nodeId": "n1", "expectedRevision": revision, "kind": "image",
				"patch": map[string]any{"count": 2}, "fieldBaselines": map[string]any{"count": baselines["count"]},
			}
			edit := func() {
				t.Helper()
				if _, err := h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "editor-drag", drag); err != nil {
					t.Fatal(err)
				}
			}
			applyConfiguration := func() operations.Result {
				t.Helper()
				result, err := h.execute(t, h.assistant(), "canvas.node.configure", "assistant-configure", configure)
				if err != nil {
					t.Fatal(err)
				}
				return result
			}
			if first == "editor" {
				edit()
			}
			receipt := applyConfiguration()
			if first == "assistant" {
				edit()
			}
			if replay := applyConfiguration(); !replay.Replayed || replay.Revision != receipt.Revision {
				t.Fatalf("应回读原配置回执，得到 %#v", replay)
			}
			_, err = h.execute(t, h.assistant(), "canvas.node.configure", "assistant-stale", configure)
			if got := opErr(t, err); got.Reason != "revision_conflict" || !reflect.DeepEqual(got.Details["fields"], []string{"count"}) {
				t.Fatalf("旧参数基准应返回冲突字段，得到 %#v", got)
			}
			_, err = h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "editor-stale", map[string]any{
				"canvasId": h.canvasID, "expectedRevision": revision,
				"changes": []map[string]any{
					{"path": []string{"nodes", "n1", "title"}, "before": "镜头1", "after": "不应提交"},
					{"path": []string{"nodes", "n1", "metadata", "count"}, "after": 3},
				},
			})
			if got := opErr(t, err); got.Reason != "revision_conflict" || !reflect.DeepEqual(got.Details["path"], []string{"nodes", "n1", "metadata", "count"}) {
				t.Fatalf("应返回冲突路径，得到 %#v", got)
			}
			raw, err := h.service.UserCanvasProject(h.userID, h.canvasID)
			if err != nil {
				t.Fatal(err)
			}
			var stored struct {
				Revision int64
				Nodes    []struct {
					Title    string
					Position struct{ X int }
					Metadata struct{ Count int }
				}
			}
			if err := json.Unmarshal(raw, &stored); err != nil {
				t.Fatal(err)
			}
			node := stored.Nodes[0]
			if node.Title != "镜头1" || node.Position.X != 45 || node.Metadata.Count != 2 || stored.Revision != revision+2 {
				t.Fatalf("应合并拖动与配置，冲突批次和重放不得更改画布，得到 %s", raw)
			}
		})
	}
}

func TestDocumentCommitManualAndAgentInterleaving(t *testing.T) {
	h := newHarness(t)
	overlay := map[string]any{
		"id": h.canvasID, "title": "手工整页",
		"nodes": []any{
			map[string]any{"id": "n1", "type": "image", "title": "手工镜头", "position": map[string]any{"x": 1, "y": 1},
				"width": 320, "height": 220, "metadata": map[string]any{"prompt": "手工"}},
			map[string]any{"id": "n2", "type": "image", "title": "镜头2", "position": map[string]any{"x": 2, "y": 2},
				"width": 320, "height": 220, "metadata": map[string]any{"prompt": "原始2"}},
		},
		"connections": []any{},
	}
	first, err := h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "manual-doc-1", map[string]any{
		"canvasId": h.canvasID, "expectedRevision": h.revisionNow(t), "document": overlay,
	})
	if err != nil {
		t.Fatal(err)
	}
	if first.Replayed || first.Caller != operations.CallerManual || first.Revision == 0 {
		t.Fatalf("手工提交信封异常: %#v", first)
	}
	agentRev := h.revisionNow(t)
	agent, err := h.execute(t, h.assistant(), "canvas.node.update", "agent-patch-1", map[string]any{
		"canvasId": h.canvasID, "nodeId": "n1", "expectedRevision": agentRev,
		"patch": map[string]any{"title": "助手改名"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if agent.Revision == first.Revision {
		t.Fatal("助手写入应推进 revision")
	}
	_, err = h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "manual-stale", map[string]any{
		"canvasId": h.canvasID, "expectedRevision": first.Revision, "document": overlay,
	})
	if got := opErr(t, err); got.Code != operations.CodeConflict {
		t.Fatalf("陈旧手工提交必须冲突: %v", err)
	}
	raw, err := h.service.UserCanvasProject(h.userID, h.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]any
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	nodes := stored["nodes"].([]any)
	title, _ := nodes[0].(map[string]any)["title"].(string)
	if title != "助手改名" {
		t.Fatalf("陈旧手工提交不得覆盖助手改动: %s", raw)
	}
}

func TestDocumentCommitReplayAndPayloadConflict(t *testing.T) {
	h := newHarness(t)
	params := map[string]any{
		"canvasId": h.canvasID, "expectedRevision": h.revisionNow(t),
		"document": map[string]any{"title": "幂等提交", "nodes": []any{}, "connections": []any{}},
	}
	first, err := h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "doc-replay", params)
	if err != nil {
		t.Fatal(err)
	}
	before := h.revisionNow(t)
	replay, err := h.execute(t, operations.ExternalCaller(false), "canvas.document.commit", "doc-replay", params)
	if err != nil {
		t.Fatal(err)
	}
	if !replay.Replayed || replay.Revision != first.Revision {
		t.Fatalf("丢失应答重放必须回读原结果: %#v", replay)
	}
	if h.revisionNow(t) != before {
		t.Fatal("重放推进了画布版本")
	}
	var receipts int64
	if err := h.service.Database().Model(&model.AgentOpRecord{}).Where("user_id = ? AND op_id = ?", h.userID, "doc-replay").Count(&receipts).Error; err != nil {
		t.Fatal(err)
	}
	if receipts != 1 {
		t.Fatalf("同一操作应只有一条回执，得到 %d", receipts)
	}
	_, err = h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "doc-replay", map[string]any{
		"canvasId": h.canvasID, "expectedRevision": h.revision,
		"document": map[string]any{"title": "不同内容", "nodes": []any{}, "connections": []any{}},
	})
	if got := opErr(t, err); got.Reason != "operation_id_reused_with_different_payload" {
		t.Fatalf("不同 payload 应为冲突，得到 %v", err)
	}
}

func TestAssistantCannotCommitDocument(t *testing.T) {
	h := newHarness(t)
	for _, descriptor := range h.registry.List(h.assistant()) {
		if descriptor.ID == "canvas.document.commit" {
			t.Fatal("助手能力发现不得包含整页文档提交")
		}
	}
	_, err := h.execute(t, h.assistant(), "canvas.document.commit", "assistant-doc", map[string]any{
		"canvasId": h.canvasID, "expectedRevision": h.revisionNow(t),
		"document": map[string]any{"title": "越权", "nodes": []any{}, "connections": []any{}},
	})
	if got := opErr(t, err); got.Code != operations.CodePermissionDenied {
		t.Fatalf("助手执行整页提交应被拒: %v", err)
	}
	empty := operations.AssistantCaller(&agentops.AssistantScope{}, false)
	_, err = h.execute(t, empty, "canvas.document.commit", "empty-scope-doc", map[string]any{
		"canvasId": h.canvasID, "expectedRevision": h.revisionNow(t),
		"document": map[string]any{"title": "空范围", "nodes": []any{}, "connections": []any{}},
	})
	if got := opErr(t, err); got.Code != operations.CodePermissionDenied {
		t.Fatalf("空助手范围执行整页提交应被拒: %v", err)
	}
}

func TestDocumentCommitRequiresExpectedRevision(t *testing.T) {
	h := newHarness(t)
	_, err := h.execute(t, operations.ManualCaller(false), "canvas.document.commit", "missing-rev", map[string]any{
		"canvasId": h.canvasID, "document": map[string]any{"title": "缺版本"},
	})
	if got := opErr(t, err); got.Code != operations.CodeInvalidArgument {
		t.Fatalf("缺少 expectedRevision 应被拒: %v", err)
	}
}
