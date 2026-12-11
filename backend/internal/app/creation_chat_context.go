package app

import (
	"errors"
	"fmt"
	"strings"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
	"infinite-canvas/backend/internal/taskdelivery"
)

// CreationChatOutput is one delivered work labeled the way the page shows it,
// so "the second one" resolves against what the user sees.
type CreationChatOutput struct {
	AssistantAttachment
	// Generation ranks runs that still have works, newest first (1 = latest).
	Generation int `json:"generation"`
	// Position is the run's slot on the page; Total counts the run's slots.
	Position int `json:"position"`
	Total    int `json:"total"`
	// Item numbers works inside one slot when a task returned several.
	Item int `json:"item,omitempty"`
}

// CreationChatUndelivered counts submitted generations without a usable work.
// A short follow-up may mean one of them, so preparation must not assume
// there is nothing to edit.
type CreationChatUndelivered struct {
	InProgress  int `json:"inProgress"`
	Unavailable int `json:"unavailable"`
}

type CreationChatGenerationContext struct {
	Outputs     []CreationChatOutput
	Undelivered CreationChatUndelivered
}

// CreationChatContextOutputs reads delivered media from the owned conversation only.
func (s *Service) CreationChatContextOutputs(userID, conversationID string) ([]AssistantAttachment, error) {
	context, err := s.CreationChatGenerationContext(userID, conversationID)
	if err != nil {
		return nil, err
	}
	outputs := make([]AssistantAttachment, 0, len(context.Outputs))
	for _, output := range context.Outputs {
		outputs = append(outputs, output.AssistantAttachment)
	}
	return outputs, nil
}

// CreationChatGenerationContext reads the conversation's generated works oldest
// first in page order, plus the generations that have no usable work yet. Use
// the same delivery projection as task receipts; provider URLs are never context references.
func (s *Service) CreationChatGenerationContext(userID, conversationID string) (*CreationChatGenerationContext, error) {
	conversation, err := s.repo.CreationConversation(nil, userID, conversationID)
	if err != nil {
		return nil, creation.MapError(err)
	}
	if conversation.Deleted || conversation.RuntimeKind != "durable" {
		return nil, creation.Conflict("创作对话已删除或不是助手对话")
	}
	rows, err := s.repo.ChatCreationContextSubmissions(userID, conversationID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.TaskID)
	}
	byTask, decodeErrors, loadErr := s.generationDeliverer().LoadedOutputsForTasks(ids)
	if loadErr != nil {
		return nil, loadErr
	}
	type runSlots struct{ slots [][]CreationChatOutput }
	runs := []*runSlots{}
	byRun := map[string]*runSlots{}
	result := &CreationChatGenerationContext{Outputs: []CreationChatOutput{}}
	seen := map[string]bool{}
	for i := len(rows) - 1; i >= 0; i-- {
		row := rows[i]
		group := byRun[row.RunID]
		if group == nil {
			group = &runSlots{}
			byRun[row.RunID] = group
			runs = append(runs, group)
		}
		works, err := s.creationChatSlotWorks(userID, row.TaskID, byTask, decodeErrors, seen, &result.Undelivered)
		if err != nil {
			return nil, err
		}
		group.slots = append(group.slots, works)
	}
	generation := 0
	for i := len(runs) - 1; i >= 0; i-- {
		delivered := false
		for _, works := range runs[i].slots {
			delivered = delivered || len(works) > 0
		}
		if !delivered {
			continue
		}
		generation++
		for position, works := range runs[i].slots {
			for j := range works {
				works[j].Generation, works[j].Position, works[j].Total = generation, position+1, len(runs[i].slots)
				if len(works) == 1 {
					works[j].Item = 0
				}
			}
		}
	}
	for _, run := range runs {
		for _, works := range run.slots {
			result.Outputs = append(result.Outputs, works...)
		}
	}
	return result, nil
}

// creationChatSlotWorks returns one slot's usable works and counts the slot as
// undelivered when it has none that the user removed on purpose.
func (s *Service) creationChatSlotWorks(userID, taskID string, byTask map[string][]localtask.CanonicalOutput, decodeErrors map[string]error, seen map[string]bool, undelivered *CreationChatUndelivered) ([]CreationChatOutput, error) {
	task, err := s.repo.TaskForUser(userID, taskID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	switch task.Status {
	case model.TaskStatusQueued, model.TaskStatusRunning:
		undelivered.InProgress++
		return nil, nil
	case model.TaskStatusSucceeded:
	default:
		undelivered.Unavailable++
		return nil, nil
	}
	projection := taskdelivery.Project(*task, byTask[task.ID], decodeErrors[task.ID], persistedFailureBlocksRetry(task.Error, task.Stage))
	works := []CreationChatOutput{}
	removed := 0
	for _, output := range projection.Outputs {
		if output.Removed {
			removed++
			continue
		}
		if output.ResourceID == "" || output.MaterializationErrorCode != "" || seen[output.ResourceID] {
			continue
		}
		resource, err := s.repo.ResourceForUser(userID, output.ResourceID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if resource.Status != model.ResourceStatusReady {
			continue
		}
		kind := strings.SplitN(resource.MimeType, "/", 2)[0]
		if kind != "image" && kind != "video" && kind != "audio" {
			continue
		}
		seen[resource.ID] = true
		works = append(works, CreationChatOutput{AssistantAttachment: AssistantAttachment{ResourceID: resource.ID, Kind: kind, Name: fmt.Sprintf("生成结果 %s/%d", task.ID, output.OutputIndex+1), MimeType: resource.MimeType, Bytes: resource.Size, DurationMs: resource.DurationMs, Purpose: "analysis"}, Item: output.OutputIndex + 1})
	}
	if len(works) == 0 && (len(projection.Outputs) == 0 || removed < len(projection.Outputs)) {
		if len(projection.Outputs) == 0 || strings.HasPrefix(projection.ResultState, "FAILED") {
			undelivered.Unavailable++
		} else {
			undelivered.InProgress++
		}
	}
	return works, nil
}
