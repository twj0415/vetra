package assistantturns

import (
	"errors"
	"strings"

	"infinite-canvas/backend/internal/model"
)

// HistoryProjection is what one history page attaches to a round: the same
// values History and RenderOutputRefs return for that round.
type HistoryProjection struct {
	State      *HistoryState
	RenderRefs []RenderOutputRef
}

// HistoryProjections reads a history page's rounds and receipts in two batch
// queries instead of several queries per round. Keys are the caller's turn IDs.
// Missing, foreign or out-of-scope rounds map to an empty projection.
func (s *Service) HistoryProjections(userID, canvasID string, turnIDs []string) (map[string]HistoryProjection, error) {
	out := make(map[string]HistoryProjection, len(turnIDs))
	normalized := map[string]string{}
	seen := map[string]bool{}
	var ids []string
	for _, turnID := range turnIDs {
		out[turnID] = HistoryProjection{RenderRefs: []RenderOutputRef{}}
		id := NormalizeTurnID(turnID)
		if id == "" {
			continue
		}
		normalized[turnID] = id
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if strings.TrimSpace(userID) == "" || len(ids) == 0 {
		return out, nil
	}
	records, err := s.loadMany(ids)
	if err != nil {
		return nil, err
	}
	var receiptIDs []string
	for _, id := range ids {
		rec, found := records[id]
		if found && (historyNeedsReceipts(rec, userID, canvasID) || s.renderOutputsEligible(rec, userID, canvasID)) {
			receiptIDs = append(receiptIDs, id)
		}
	}
	receipts := map[string][]model.AgentOpRecord{}
	if len(receiptIDs) > 0 && s.storeReady() {
		rows, err := s.store.SucceededByTurns(nil, userID, receiptIDs)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			receipts[row.TurnID] = append(receipts[row.TurnID], row)
		}
	}
	for turnID, id := range normalized {
		rec, found := records[id]
		if !found {
			continue
		}
		state, err := s.historyState(rec, userID, canvasID, func() ([]model.AgentOpRecord, error) { return receipts[id], nil })
		if err != nil {
			return nil, err
		}
		projection := HistoryProjection{State: state, RenderRefs: []RenderOutputRef{}}
		if s.renderOutputsEligible(rec, userID, canvasID) {
			projection.RenderRefs = renderRefsFromReceipts(rec, receipts[id])
		}
		out[turnID] = projection
	}
	return out, nil
}

// loadMany is load for several rounds. Rows come from one batch read; rounds
// without a row fall back to load, which still imports legacy round files.
// Missing rounds are absent from the result, matching History's nil state.
func (s *Service) loadMany(ids []string) (map[string]Record, error) {
	records := make(map[string]Record, len(ids))
	if s.storeReady() {
		rows, err := s.store.GetMany(nil, ids)
		if err != nil {
			return nil, err
		}
		for i := range rows {
			rec, err := recordFromModel(&rows[i])
			if err != nil {
				return nil, err
			}
			records[rows[i].TurnID] = rec
		}
	}
	for _, id := range ids {
		if _, found := records[id]; found {
			continue
		}
		rec, err := s.load(nil, id)
		if err != nil {
			var turnErr *Error
			if isMissing(err) || (errors.As(err, &turnErr) && turnErr.Reason == ReasonNotFound) {
				continue
			}
			return nil, err
		}
		records[id] = rec
	}
	return records, nil
}
