package task

import (
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/canvasdocument"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	"strings"
)

func ValidateTarget(repo *repository.Repository, task *model.Task) error {
	user := task.UserID
	var err error
	var input map[string]any
	if task.InputJSON != "" {
		if err = json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
			return fmt.Errorf("%w: %v", repository.ErrTaskInputInvalid, err)
		}
	}
	meta, _ := input["metadata"].(map[string]any)
	turnID, _ := meta["assistantTurnId"].(string)
	fromProposal := task.ClientOperationID != nil && strings.HasPrefix(*task.ClientOperationID, "proposal:")
	if fromProposal || turnID != "" {
		var turn model.AssistantTurn
		if turnID == "" {
			return targetDenied("task_proposal_invalid", "原生成提议已失效，请重新确认")
		}
		if err := repo.DB().First(&turn, "turn_id = ? AND user_id = ? AND canvas_id = ?", turnID, user, task.ProjectID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return targetDenied("task_proposal_invalid", "原生成提议已失效，请重新确认")
			}
			return err
		}
		if turn.Undone {
			return targetDenied("task_proposal_invalid", "原生成提议已失效，请重新确认")
		}
	}
	nodeID, _ := meta["nodeId"].(string)
	canvasID, _ := meta["canvasId"].(string)
	if nodeID == "" {
		nodeID, _ = input["nodeId"].(string)
	}
	if canvasID == "" {
		canvasID, _ = input["canvasId"].(string)
	}
	sourceNodeID, _ := meta["sourceNodeId"].(string)
	if nodeID == "" && sourceNodeID == "" {
		return nil
	}
	if canvasID == "" {
		canvasID = task.ProjectID
	}
	canvas, err := repo.CanvasProjectForUser(user, canvasID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return targetDenied("task_target_invalid", "任务目标画布不可用")
		}
		return err
	}
	nodes, err := canvasdocument.Nodes([]byte(canvas.PayloadJSON))
	if err != nil {
		return err
	}
	for _, id := range []string{nodeID, sourceNodeID} {
		if id == "" {
			continue
		}
		node := nodes[id]
		if node == nil {
			return targetDenied("task_target_invalid", "任务目标或来源节点不存在")
		}
	}
	return nil
}
func targetDenied(reason, message string) error {
	return &kernel.AppError{Status: 403, Code: 403, Reason: kernel.ErrorReason(reason), Message: message}
}
