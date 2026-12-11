package app

import (
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/skills"
)

// AssistantTurnHistoryState supplements pi's conversation history with authoritative business receipts.
// It is a read projection: reading history never settles or cancels an active turn.
type AssistantTurnHistoryState struct {
	ClientRequestID string
	PermissionMode  string `json:"permissionMode"`
	Change          *AssistantTurnChange
	Undone          bool
	SkillPins       []skills.Pin
}

func (s *Service) ReadAssistantTurnHistoryState(userID, canvasID, turnID string) (*AssistantTurnHistoryState, error) {
	state, err := s.assistantTurnsOrInit().History(userID, canvasID, turnID)
	if err != nil || state == nil {
		return nil, err
	}
	return assistantTurnHistoryState(state), nil
}

func assistantTurnHistoryState(state *assistantturns.HistoryState) *AssistantTurnHistoryState {
	if state == nil {
		return nil
	}
	return &AssistantTurnHistoryState{ClientRequestID: state.ClientRequestID, Change: state.Change, Undone: state.Undone, PermissionMode: state.PermissionMode, SkillPins: state.SkillPins}
}

// AssistantTurnHistoryView is one round's business projection on a history page.
type AssistantTurnHistoryView struct {
	State   *AssistantTurnHistoryState
	Outputs []AssistantOutput
}

// AssistantTurnHistoryViews is ReadAssistantTurnHistoryState plus
// AssistantTurnOutputs for a whole history page, read in batches. Every
// requested ID has an entry; unknown rounds have a nil state and no outputs.
func (s *Service) AssistantTurnHistoryViews(userID, canvasID string, turnIDs []string) (map[string]AssistantTurnHistoryView, error) {
	projections, err := s.assistantTurnsOrInit().HistoryProjections(userID, canvasID, turnIDs)
	if err != nil {
		return nil, err
	}
	views := make(map[string]AssistantTurnHistoryView, len(projections))
	canvasOwned := map[string]bool{}
	for turnID, projection := range projections {
		outputs, err := s.verifiedAssistantOutputs(userID, projection.RenderRefs, canvasOwned)
		if err != nil {
			return nil, err
		}
		views[turnID] = AssistantTurnHistoryView{State: assistantTurnHistoryState(projection.State), Outputs: outputs}
	}
	return views, nil
}

// CheckAssistantProposalRunnable rejects starting a suggested generation from an undone round.
func (s *Service) CheckAssistantProposalRunnable(userID, canvasID, turnID string) error {
	return s.assistantTurnsOrInit().CheckProposalRunnable(userID, canvasID, turnID)
}
