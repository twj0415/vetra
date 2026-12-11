package creation

import (
	"encoding/json"
	"errors"
	"maps"
	"strings"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

type ChatGeneration struct {
	ClientRequestID string      `json:"clientRequestId"`
	OriginTurnID    string      `json:"originTurnId,omitempty"`
	Draft           ChatDraft   `json:"draft"`
	Request         TaskRequest `json:"request"`
}

// GenerateChat consumes frozen, verified generation context from an explicit UI submission.
// A repeated request keeps the original run and its per-item task receipts.
func (s *Service) GenerateChat(userID, conversationID string, cmd ChatGeneration) (*Detail, error) {
	if cmd.ClientRequestID == "" || len(cmd.ClientRequestID) > 80 || strings.TrimSpace(cmd.ClientRequestID) != cmd.ClientRequestID {
		return nil, kernel.BadAuthRequest("请求标识无效")
	}
	if metadata, ok := cmd.Request.Input["metadata"].(map[string]any); ok {
		if _, retry := metadata["retryOf"]; retry {
			return nil, kernel.BadAuthRequest("请在原任务上重试，不能为重试新建生成记录")
		}
	}
	if cmd.Draft.ID != "" || cmd.Draft.ExpectedRevision != 0 || cmd.Draft.UseDefaultCount || cmd.Draft.Model == "" || cmd.Draft.ConversationID != conversationID {
		return nil, kernel.BadAuthRequest("请提交当前输入区完整的生成参数")
	}
	if err := s.chatConversation(userID, conversationID); err != nil {
		return nil, err
	}
	if cmd.OriginTurnID == "" {
		return nil, kernel.BadAuthRequest("请先准备生成上下文")
	}
	{
		if len(cmd.OriginTurnID) > 64 || strings.TrimSpace(cmd.OriginTurnID) != cmd.OriginTurnID {
			return nil, kernel.BadAuthRequest("生成来源消息无效")
		}
		turn, err := s.repo.AssistantTurnByID(nil, cmd.OriginTurnID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, MapError(err)
		}
		if err != nil || turn.UserID != userID || turn.ScopeKind != "creation" || turn.ScopeID != conversationID || turn.Undone || turn.State != "settled" {
			return nil, kernel.BadAuthRequest("生成来源消息无效或尚未完成")
		}
		frozen, err := contextcontract.Decode(turn.ContextJSON)
		if err != nil || frozen.Result == nil || frozen.Result.Status != "ready" || frozen.ValidateResult(*frozen.Result) != nil {
			return nil, Conflict("生成上下文尚未准备完成")
		}
		result := frozen.Result
		if frozen.Input.Preferences.RequestID != cmd.ClientRequestID {
			return nil, Conflict("生成请求与准备来源不一致")
		}
		config, _ := cmd.Request.Input["config"].(map[string]any)
		if !maps.Equal(frozen.Input.Preferences.Options, cmd.Draft.Options) || !maps.Equal(frozen.Input.Preferences.Options, contextcontract.Options(config)) {
			return nil, Conflict("生成选项与已准备的上下文不一致")
		}
		if frozen.Input.Kind != cmd.Draft.Kind || frozen.Input.Preferences.Model != cmd.Draft.Model || frozen.Input.Preferences.Count != cmd.Draft.Count || cmd.Draft.Intent == nil || cmd.Draft.Intent.Operation != result.Operation || len(cmd.Draft.Intent.References) != len(result.References) {
			return nil, Conflict("生成参数与已准备的上下文不一致")
		}
		for i, ref := range result.References {
			if actual := cmd.Draft.Intent.References[i]; actual.ResourceID != ref.ResourceID || actual.Role != ref.Role {
				return nil, Conflict("生成引用与已准备的上下文不一致")
			}
		}
		resources, err := s.chatDraftReferences(userID, cmd.Draft)
		if err != nil {
			return nil, err
		}
		kinds := map[string]string{}
		for id, resource := range resources {
			kinds[id] = chatResourceKind(resource)
		}
		if cmd.Draft.Prompt != contextcontract.ExecutionPrompt(*result, kinds) {
			return nil, Conflict("生成提示词与已准备的上下文不一致")
		}
	}
	cmd.Draft.Prompt = strings.TrimSpace(cmd.Draft.Prompt)
	cmd.Request.RequestID = cmd.ClientRequestID
	key := directGenerationKey(conversationID, cmd.ClientRequestID)
	run, err := s.repo.CreationRunByClientKey(userID, "chat:"+key)
	var detail *Detail
	if err == nil {
		if run.Status == "cancelled" {
			return nil, Conflict("原请求已封存，请使用新的请求标识")
		}
		var original ChatDraft
		if err = json.Unmarshal([]byte(run.StateJSON), &original); err != nil {
			return nil, err
		}
		original.ID = ""
		original.ExpectedRevision = 0
		if run.OriginTurnID != cmd.OriginTurnID || Hash(original) != Hash(cmd.Draft) {
			return nil, Conflict("本次请求的内容已变化，请使用新的请求标识")
		}
		detail, err = s.Get(userID, run.ID)
	} else if errors.Is(err, gorm.ErrRecordNotFound) {
		detail, err = s.saveChatDraft(userID, cmd.OriginTurnID, key, cmd.Draft)
	}
	if err != nil {
		return nil, MapError(err)
	}
	approval := ChatApproval{Revision: detail.Run.Revision, Count: cmd.Draft.Count, Request: cmd.Request}
	if detail.Run.Status == "submitted" {
		_, _, hash, e := s.quoteChat(userID, run, approval)
		if e != nil {
			return nil, e
		}
		items, e := s.repo.CreationSubmissions(userID, run.ID)
		if e != nil {
			return nil, MapError(e)
		}
		for _, item := range items {
			if item.RequestHash == hash && item.ProposalVersion == approval.Revision && item.RevokedAt == nil {
				return detail, nil
			}
		}
		return nil, Conflict("重复提交的执行请求已变化")
	} else {
		quote, e := s.PrepareChat(userID, detail.Run.ID, approval)
		if e != nil {
			return nil, e
		}
		approval.SnapshotHash = quote["snapshotHash"].(string)
	}
	if _, err = s.ConfirmChat(userID, detail.Run.ID, approval); err != nil {
		return nil, err
	}
	return s.Get(userID, detail.Run.ID)
}

func (s *Service) ChatGenerationReceipt(userID, conversationID, requestID string) (*Detail, error) {
	if requestID == "" || len(requestID) > 80 || strings.TrimSpace(requestID) != requestID {
		return nil, kernel.BadAuthRequest("请求标识无效")
	}
	if err := s.chatConversation(userID, conversationID); err != nil {
		return nil, err
	}
	run, err := s.repo.CreationRunByClientKey(userID, "chat:"+directGenerationKey(conversationID, requestID))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, &kernel.AppError{Status: kernel.CodeNotFound, Code: kernel.CodeNotFound, Reason: ReasonRequestPending, Message: msgNotFound}
	}
	if err != nil {
		return nil, MapError(err)
	}
	return s.Get(userID, run.ID)
}

func directGenerationKey(conversationID, requestID string) string {
	return "direct:" + Hash([]string{conversationID, requestID})
}

// ChatClientKey is the run idempotency key for one UI generation request.
func ChatClientKey(conversationID, requestID string) string {
	return "chat:" + directGenerationKey(conversationID, requestID)
}

// ResolveChatGeneration fences a lost request before the UI enables a new one.
// The application serializes this with GenerateChat: an already admitted task is
// returned intact; a delayed request can never execute after its fence is saved.
func (s *Service) ResolveChatGeneration(userID, conversationID, requestID string) (*Detail, error) {
	if requestID == "" || len(requestID) > 80 || strings.TrimSpace(requestID) != requestID {
		return nil, kernel.BadAuthRequest("请求标识无效")
	}
	if err := s.chatConversation(userID, conversationID); err != nil {
		return nil, err
	}
	key := "chat:" + directGenerationKey(conversationID, requestID)
	run, err := s.repo.CreationRunByClientKey(userID, key)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		if err := s.validateRunQuota(userID, s.repo, true, 2); err != nil {
			return nil, err
		}
		run = &model.CreationRun{ID: s.deps.newID(), UserID: userID, ConversationID: conversationID, ClientKey: key, Revision: 1, Status: "cancelled", StateJSON: "{}"}
		if err := s.repo.SaveChatCreationRun(run); err != nil {
			return nil, MapError(err)
		}
	} else if err != nil {
		return nil, MapError(err)
	}
	if run.Status == "draft" {
		return s.CancelChat(userID, run.ID, run.Revision)
	}
	return s.Get(userID, run.ID)
}
