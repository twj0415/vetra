package handler

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/model"
)

// 灵感作品只保存资源引用：接口行为、归属隔离和资源校验都按本地工作区真实数据验证。
func TestInspirationLibraryCRUD(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	api := env.router.Group("/api")
	RegisterInspirationRoutes(api, env.service)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	resources := []model.Resource{
		{ID: "cover-res", UserID: owner.ID, Kind: "image", Status: model.ResourceStatusReady, Provider: "local", MimeType: "image/png", Size: 128},
		{ID: "ref-res", UserID: owner.ID, Kind: "image", Status: model.ResourceStatusReady, Provider: "local", MimeType: "image/jpeg", Size: 256},
		{ID: "pending-res", UserID: owner.ID, Kind: "image", Status: model.ResourceStatusPending, Provider: "local", MimeType: "image/png", Size: 64},
		{ID: "other-res", UserID: "someone-else", Kind: "image", Status: model.ResourceStatusReady, Provider: "local", MimeType: "image/png", Size: 64},
	}
	for index := range resources {
		if err := env.repo.CreateResource(&resources[index]); err != nil {
			t.Fatal(err)
		}
	}
	call := func(method, path string, body any) (int, map[string]any) {
		t.Helper()
		data, _ := json.Marshal(body)
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		env.router.ServeHTTP(w, req)
		var result struct {
			Code int            `json:"code"`
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatalf("%s %s: invalid envelope %s", method, path, w.Body.String())
		}
		return w.Code, result.Data
	}
	payload := func(cover string) map[string]any {
		return map[string]any{
			"title": "品牌 Logo 提案", "description": "客户选稿", "category": "Logo 设计",
			"cover":      map[string]any{"name": "cover.png", "resourceId": cover, "mimeType": "application/octet-stream", "size": 1},
			"references": []any{map[string]any{"name": "ref.jpg", "resourceId": "ref-res"}},
			"prompt":     "按 2x2 排列四个标志", "skillIds": []string{"design", "design", " "},
			"creation": map[string]any{"mode": "image", "image": map[string]any{"model": "m", "count": 1, "options": map[string]any{}}},
		}
	}

	// 未就绪或他人的资源不能引用；resourceId 必须属于当前用户。
	if status, _ := call("POST", "/api/inspirations", payload("pending-res")); status != 400 {
		t.Fatalf("pending resource accepted: %d", status)
	}
	if status, _ := call("POST", "/api/inspirations", payload("other-res")); status != 400 {
		t.Fatalf("foreign resource accepted: %d", status)
	}
	if status, _ := call("POST", "/api/inspirations", payload("missing-res")); status != 400 {
		t.Fatalf("unknown resource accepted: %d", status)
	}
	// 空技能 id 不是“没选技能”，必须拒绝，避免落入默认权限/额度兜底。
	if status, _ := call("POST", "/api/inspirations", payload("cover-res")); status != 400 {
		t.Fatalf("blank skill id accepted: %d", status)
	}

	body := payload("cover-res")
	body["skillIds"] = []string{"design", "design"}
	status, data := call("POST", "/api/inspirations", body)
	if status != 200 {
		t.Fatalf("create failed: %d %v", status, data)
	}
	created := data["inspiration"].(map[string]any)
	id := created["id"].(string)
	// 服务端按资源记录回填 mime/size，客户端上报的值被忽略。
	cover := created["cover"].(map[string]any)
	if cover["mimeType"] != "image/png" || cover["size"].(float64) != 128 {
		t.Fatalf("cover not backfilled from resource: %v", cover)
	}
	if len(created["skillIds"].([]any)) != 1 {
		t.Fatalf("duplicate skills not collapsed: %v", created["skillIds"])
	}

	status, data = call("GET", "/api/inspirations", nil)
	if status != 200 || len(data["inspirations"].([]any)) != 1 {
		t.Fatalf("list failed: %d %v", status, data)
	}

	updated := payload("ref-res")
	updated["title"] = "更新后的提案"
	updated["skillIds"] = []string{"design"}
	status, data = call("PUT", "/api/inspirations/"+id, updated)
	if status != 200 || data["inspiration"].(map[string]any)["title"] != "更新后的提案" {
		t.Fatalf("update failed: %d %v", status, data)
	}
	if status, _ := call("PUT", "/api/inspirations/not-exist", updated); status != 404 {
		t.Fatalf("update of missing row should be 404, got %d", status)
	}

	// 分类为空时落回“其他”，避免列表里出现空白分组。
	blank := payload("cover-res")
	blank["category"] = "  "
	blank["skillIds"] = []string{}
	if status, data := call("POST", "/api/inspirations", blank); status != 200 || data["inspiration"].(map[string]any)["category"] != "其他" {
		t.Fatalf("blank category not defaulted: %d %v", status, data)
	}

	if status, _ := call("DELETE", "/api/inspirations/"+id, nil); status != 200 {
		t.Fatalf("delete failed: %d", status)
	}
	if status, _ := call("DELETE", "/api/inspirations/"+id, nil); status != 404 {
		t.Fatalf("second delete should be 404, got %d", status)
	}
	if status, data := call("GET", "/api/inspirations", nil); status != 200 || len(data["inspirations"].([]any)) != 1 {
		t.Fatalf("unexpected rows after delete: %d %v", status, data)
	}
}

// 灵感作品被删除前必须参与资源引用扫描，否则封面会在 24 小时后被 detached GC 回收。
func TestInspirationCoversProtectResources(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	resource := model.Resource{ID: "cover-res", UserID: owner.ID, Kind: "image", Status: model.ResourceStatusReady, Provider: "local", MimeType: "image/png", Size: 8}
	if err := env.repo.CreateResource(&resource); err != nil {
		t.Fatal(err)
	}
	if _, err := env.service.CreateInspiration(owner.ID, inspirationRequest("cover-res")); err != nil {
		t.Fatal(err)
	}
	snapshot, err := env.repo.ResourceReferenceSnapshot(owner.ID, "", []string{"cover-res"})
	if err != nil {
		t.Fatal(err)
	}
	for _, document := range snapshot.Documents {
		if document.Kind == "灵感作品" && document.ID != "" {
			return
		}
	}
	t.Fatalf("inspiration row missing from resource reference snapshot: %+v", snapshot.Documents)
}

func inspirationRequest(cover string) app.InspirationRequest {
	return app.InspirationRequest{
		Title: "封面作品", Category: "海报设计", Prompt: "一张海报",
		Cover:      app.InspirationImage{Name: "cover.png", ResourceID: cover},
		References: []app.InspirationImage{},
		Creation:   json.RawMessage(`{"mode":"image"}`),
		SkillIDs:   []string{},
	}
}
