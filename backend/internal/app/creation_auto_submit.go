package app

import (
	"errors"
	"log"
	"strings"
	"time"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/model"
)

// AutoSubmitCreationGeneration submits a settled, ready preparation turn that
// carries a frozen request template. It is idempotent on the preparation's
// request ID: a repeat returns the existing run, and a fenced (cancelled)
// request is never resurrected.
func (s *Service) AutoSubmitCreationGeneration(userID, turnID string) (*creation.Detail, error) {
	turn, err := s.repo.AssistantTurnByID(nil, turnID)
	if err != nil {
		return nil, err
	}
	if turn.UserID != userID || turn.ScopeKind != "creation" || turn.Undone || turn.State != "settled" || turn.ContextJSON == "" {
		return nil, Forbidden("生成来源消息无效或尚未完成")
	}
	envelope, err := contextcontract.Decode(turn.ContextJSON)
	if err != nil {
		return nil, err
	}
	if envelope.Input.Template == nil || envelope.Result == nil || envelope.Result.Status != "ready" {
		// Requests prepared before templates existed are still submitted by the UI.
		return nil, nil
	}
	if !autoSubmittableTemplate(envelope.Input.Template) {
		// A browser-configured channel's credentials are scrubbed from the frozen
		// template, so Go cannot submit it. Leave it to the UI without creating a
		// draft; a draft here would strand the request with no submission.
		return nil, nil
	}
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	domain := s.creationChatDomain(s.repo)
	if run, lookupErr := s.repo.CreationRunByClientKey(userID, creation.ChatClientKey(turn.ScopeID, envelope.Input.Preferences.RequestID)); lookupErr == nil && run.Status != "draft" {
		if run.Status == "cancelled" {
			return nil, creation.Conflict("原请求已封存，不会再提交")
		}
		return domain.Get(userID, run.ID)
	} else if lookupErr != nil && !errors.Is(lookupErr, gorm.ErrRecordNotFound) {
		return nil, lookupErr
	}
	cmd, err := domain.AutoGeneration(userID, turn.ScopeID, turnID, envelope)
	if err != nil {
		return nil, err
	}
	return domain.GenerateChat(userID, turn.ScopeID, cmd)
}

// autoSubmittableTemplate reports whether Go can resolve the template's
// credentials itself: a system channel, a logical model, a workflow provider,
// or a config that still carries its own key.
func autoSubmittableTemplate(template *contextcontract.Template) bool {
	if template.LogicalModelID != "" || template.Provider != "" {
		return true
	}
	config, _ := template.Input["config"].(map[string]any)
	channelID, _ := config["channelId"].(string)
	apiKey, _ := config["apiKey"].(string)
	return strings.TrimSpace(channelID) != "" || strings.TrimSpace(apiKey) != ""
}

const (
	// creationRecoveryWindow bounds how long after settlement a stranded
	// request may still be submitted without the UI. Older requests are left
	// to the page, which reads the receipt before submitting.
	creationRecoveryWindow = 15 * time.Minute
	// creationRecoveryMaxFailures stops retrying a request whose submission
	// keeps failing, so it cannot be admitted much later once the cause clears.
	creationRecoveryMaxFailures = 3
)

// RecoverPendingCreationSubmissions resumes ready preparations whose submission
// was interrupted (process restart between settlement and admission).
func (s *Service) RecoverPendingCreationSubmissions(limit int) error {
	if limit <= 0 {
		limit = 50
	}
	cutoff := time.Now().Add(-creationRecoveryWindow)
	var turns []model.AssistantTurn
	// updated_at comes first so old rows are rejected before SQLite reads their
	// large context_json. The parameter uses the local zone that GORM writes.
	err := s.repo.DB().Where("updated_at >= ? AND scope_kind = ? AND state = ? AND undone = ? AND context_json LIKE ?", cutoff, "creation", "settled", false, `%"template":%`).
		Order("updated_at DESC").Limit(limit).Find(&turns).Error
	if err != nil {
		return err
	}
	recent := map[string]bool{}
	for _, turn := range turns {
		// SQLite compares the stored text; a row written under another zone
		// offset can pass that filter, so the window is enforced again here.
		if turn.UpdatedAt.Before(cutoff) {
			continue
		}
		recent[turn.TurnID] = true
		if s.creationRecoveryFailureCount(turn.TurnID) >= creationRecoveryMaxFailures {
			continue
		}
		envelope, decodeErr := contextcontract.Decode(turn.ContextJSON)
		if decodeErr != nil || envelope.Result == nil || envelope.Result.Status != "ready" || envelope.Input.Template == nil {
			continue
		}
		// Only a missing run is a stranded submission; drafts and fenced runs
		// are owned by GenerateChat / ResolveChatGeneration.
		if _, lookupErr := s.repo.CreationRunByClientKey(turn.UserID, creation.ChatClientKey(turn.ScopeID, envelope.Input.Preferences.RequestID)); !errors.Is(lookupErr, gorm.ErrRecordNotFound) {
			continue
		}
		if _, submitErr := s.AutoSubmitCreationGeneration(turn.UserID, turn.TurnID); submitErr != nil {
			failures := s.recordCreationRecoveryFailure(turn.TurnID)
			log.Printf("creation_auto_submit_recovery_failed turn=%q attempt=%d error_type=%T", turn.TurnID, failures, submitErr)
		}
	}
	s.pruneCreationRecoveryFailures(recent)
	return nil
}

func (s *Service) creationRecoveryFailureCount(turnID string) int {
	s.creationRecoveryMu.Lock()
	defer s.creationRecoveryMu.Unlock()
	return s.creationRecoveryFailures[turnID]
}

func (s *Service) recordCreationRecoveryFailure(turnID string) int {
	s.creationRecoveryMu.Lock()
	defer s.creationRecoveryMu.Unlock()
	if s.creationRecoveryFailures == nil {
		s.creationRecoveryFailures = map[string]int{}
	}
	s.creationRecoveryFailures[turnID]++
	return s.creationRecoveryFailures[turnID]
}

// pruneCreationRecoveryFailures forgets turns that left the recovery window.
func (s *Service) pruneCreationRecoveryFailures(recent map[string]bool) {
	s.creationRecoveryMu.Lock()
	defer s.creationRecoveryMu.Unlock()
	for turnID := range s.creationRecoveryFailures {
		if !recent[turnID] {
			delete(s.creationRecoveryFailures, turnID)
		}
	}
}
