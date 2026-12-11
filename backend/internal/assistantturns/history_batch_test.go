package assistantturns_test

import (
	"fmt"
	"reflect"
	"testing"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/assistantturns"
)

// HistoryProjections 是历史页用的批量读取，必须与逐轮的 History + RenderOutputRefs 给出相同结果；
// 两条路径共用 historyState / renderRefsFromReceipts，但各自做“这一轮能不能读”的判断，
// 这里把它们钉在一起，改动任何一边都会在这里暴露出分歧。
func seedHistoryPage(t *testing.T, fx *turnFixture, count int) []string {
	t.Helper()
	fx.appendNode(t, "edited-video")
	ids := make([]string, 0, count)
	for i := 0; i < count; i++ {
		turnID := fmt.Sprintf("aabbccdd1122%04x", i)
		ids = append(ids, turnID)
		if _, err := fx.turns.Begin(fx.userID, fx.canvasID, turnID, assistantturns.Input{AssetIDs: []string{"a1"}}); err != nil {
			t.Fatal(err)
		}
		doc := fx.readCanvas(t)
		for _, raw := range doc["nodes"].([]any) {
			if node := raw.(map[string]any); node["id"] == "edited-video" {
				node["title"] = fmt.Sprintf("edit-%d", i)
			}
		}
		revision := fx.writeCanvas(t, doc)
		fx.receipt(t, turnID, fmt.Sprintf("edit-%d", i), "canvas.node.update", map[string]any{"canvasId": fx.canvasID, "revision": revision, "nodeId": "edited-video"})
		if i%3 == 0 {
			// 两条渲染回执：顺序由创建时间和 opId 决定，批量路径不能改变它。
			fx.receipt(t, turnID, fmt.Sprintf("render-b-%d", i), "canvas.timeline.render", map[string]any{"canvasId": fx.canvasID, "taskId": fmt.Sprintf("task-b-%d", i), "sourceRevision": 2})
			fx.receipt(t, turnID, fmt.Sprintf("render-a-%d", i), "canvas.timeline.render", map[string]any{"canvasId": fx.canvasID, "taskId": fmt.Sprintf("task-a-%d", i)})
		}
		if i%2 == 0 { // 一半已结算，一半保持进行中（进行中的回合从回执重建变更）
			if err := fx.turns.Finalize(turnID); err != nil {
				t.Fatal(err)
			}
		}
	}
	return ids
}

func TestHistoryProjectionsMatchPerTurnReads(t *testing.T) {
	fx := openTurnFixture(t)
	ids := seedHistoryPage(t, fx, 12)
	// 无效 ID、不存在的 ID、重复 ID 都要得到与逐轮读取相同的结果。
	probe := append([]string{"not-a-turn-id!", "ffffffffffffffff", ids[0]}, ids...)

	got, err := fx.turns.HistoryProjections(fx.userID, fx.canvasID, probe)
	if err != nil {
		t.Fatal(err)
	}
	for _, turnID := range probe {
		wantState, err := fx.turns.History(fx.userID, fx.canvasID, turnID)
		if err != nil {
			t.Fatal(err)
		}
		wantRefs, err := fx.turns.RenderOutputRefs(fx.userID, fx.canvasID, turnID)
		if err != nil {
			t.Fatal(err)
		}
		projection, present := got[turnID]
		if !present {
			t.Fatalf("%s: 批量结果缺少这个 ID", turnID)
		}
		if !reflect.DeepEqual(projection.State, wantState) {
			t.Fatalf("%s: 状态不一致\n批量 %+v\n逐轮 %+v", turnID, projection.State, wantState)
		}
		if !reflect.DeepEqual(projection.RenderRefs, wantRefs) {
			t.Fatalf("%s: 渲染引用不一致\n批量 %+v\n逐轮 %+v", turnID, projection.RenderRefs, wantRefs)
		}
	}
	if got["ffffffffffffffff"].State != nil || len(got["ffffffffffffffff"].RenderRefs) != 0 {
		t.Fatalf("不存在的回合不能有内容: %+v", got["ffffffffffffffff"])
	}
}

func TestHistoryProjectionsDoNotLeakAcrossOwnerOrCanvas(t *testing.T) {
	fx := openTurnFixture(t)
	ids := seedHistoryPage(t, fx, 6)
	for _, scope := range []struct{ user, canvas string }{{"someone-else", fx.canvasID}, {fx.userID, "other-canvas"}, {"", fx.canvasID}} {
		got, err := fx.turns.HistoryProjections(scope.user, scope.canvas, ids)
		if err != nil {
			t.Fatal(err)
		}
		for _, turnID := range ids {
			if got[turnID].State != nil || len(got[turnID].RenderRefs) != 0 {
				t.Fatalf("%s 向 user=%q canvas=%q 泄漏了内容: %+v", turnID, scope.user, scope.canvas, got[turnID])
			}
		}
	}
}

// 历史页一次读取的查询数不能随回合数增长，否则又回到每轮单独查库。
func TestHistoryProjectionsQueryCountDoesNotGrowWithPageSize(t *testing.T) {
	fx := openTurnFixture(t)
	ids := seedHistoryPage(t, fx, 12)
	queries := func(turnIDs []string) int {
		count := 0
		name := fmt.Sprintf("test:count-queries:%d", len(turnIDs))
		if err := fx.db.Callback().Query().Register(name, func(*gorm.DB) { count++ }); err != nil {
			t.Fatal(err)
		}
		defer fx.db.Callback().Query().Remove(name)
		if _, err := fx.turns.HistoryProjections(fx.userID, fx.canvasID, turnIDs); err != nil {
			t.Fatal(err)
		}
		return count
	}
	small, large := queries(ids[:3]), queries(ids)
	if small != large {
		t.Fatalf("查询数随页面大小增长: 3 轮 %d 次，12 轮 %d 次", small, large)
	}
	if large > 3 {
		t.Fatalf("批量读取应只需常数次查询，实际 %d 次", large)
	}
}
