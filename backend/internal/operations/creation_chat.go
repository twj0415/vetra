package operations

import (
	"encoding/json"
	"infinite-canvas/backend/internal/creation"
)

type creationChatPort interface {
	SaveCreationChatDraft(string, string, string, creation.ChatDraft) (*creation.Detail, error)
	CreationChatDrafts(string, string) ([]creation.Detail, error)
}

func registerCreationChatOps(r *Registry) {
	r.Register(Op{ID: "creation.draft.upsert", Summary: "保存或修改当前创作对话的图片/视频草稿，不生成不扣费。修改必须传当前 revision；references 是明确引用的资源 ID", Scope: ScopeConversation, AssistantCanvas: true, ReplaySafe: true,
		Params: json.RawMessage(`{"type":"object","properties":{"conversationId":{"type":"string"},"id":{"type":"string"},"expectedRevision":{"type":"integer"},"kind":{"type":"string","enum":["image","video"]},"prompt":{"type":"string"},"model":{"type":"string"},"count":{"type":"integer","minimum":1,"maximum":15},"useDefaultCount":{"type":"boolean","description":"仅图片未指定数量时为 true，count 必须为 1；界面应用已保存默认数量"},"options":{"type":"object","additionalProperties":{"type":"string"}},"references":{"type":"array","items":{"type":"string"}}},"required":["conversationId","kind","prompt","count"]}`),
		Handler: func(ctx *Context, raw json.RawMessage) (any, error) {
			if ctx.TurnID != "" {
				return nil, PreconditionFailed("creation_mode_required", "请在图片或视频模式点击生成", nil)
			}
			var draft creation.ChatDraft
			if err := decodeParams(raw, &draft); err != nil {
				return nil, err
			}
			port, ok := ctx.Domain.(creationChatPort)
			if !ok {
				return nil, PreconditionFailed("creation_unavailable", "创作草稿端口不可用", nil)
			}
			return port.SaveCreationChatDraft(ctx.UserID, ctx.TurnID, ctx.OperationID, draft)
		},
	})
	r.Register(Op{ID: "creation.draft.get", Summary: "读取当前创作对话的生成草稿与任务 ID", ReadOnly: true, Scope: ScopeConversation, AssistantCanvas: true,
		Params: json.RawMessage(`{"type":"object","properties":{"conversationId":{"type":"string"}},"required":["conversationId"]}`),
		Handler: func(ctx *Context, raw json.RawMessage) (any, error) {
			var args struct {
				ConversationID string `json:"conversationId"`
			}
			if err := decodeParams(raw, &args); err != nil {
				return nil, err
			}
			port, ok := ctx.Domain.(creationChatPort)
			if !ok {
				return nil, PreconditionFailed("creation_unavailable", "创作草稿端口不可用", nil)
			}
			return port.CreationChatDrafts(ctx.UserID, args.ConversationID)
		},
	})
}
