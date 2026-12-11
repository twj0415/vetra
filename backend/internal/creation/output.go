package creation

import (
	"errors"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"
)

func (s *Service) RemoveOutput(userID, runID, submissionID string, outputIndex int) (string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(runID) == "" || strings.TrimSpace(submissionID) == "" || outputIndex < 0 {
		return "", kernel.BadAuthRequest("作品标识无效")
	}
	var taskID string
	err := s.repo.MutateCreationRun(userID, runID, func(run *model.CreationRun, repo *repository.Repository) error {
		item, err := repo.CreationSubmission(userID, runID, submissionID)
		if err != nil {
			return err
		}
		if item.RevokedAt != nil || item.TaskID == nil || *item.TaskID == "" {
			return Conflict("作品尚未提交或提交项已撤销")
		}
		taskID = *item.TaskID
		task, err := repo.TaskForUser(userID, taskID)
		if err != nil {
			return err
		}
		if task.CreationSubmissionID == nil || *task.CreationSubmissionID != item.ID {
			return Conflict("作品与提交记录不一致")
		}
		if task.Status != model.TaskStatusSucceeded {
			return Conflict("只能移除已生成并保存的作品")
		}
		rows, err := repo.GenerationOutputResults(taskID)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if row.ID != localtask.OutputResultID(taskID, outputIndex) {
				continue
			}
			output, err := localtask.DecodeOutputPayload(row.Payload)
			if err != nil {
				return err
			}
			if output.OutputIndex != outputIndex {
				return Conflict("作品与任务结果不一致")
			}
			if row.UserID != userID {
				return kernel.NotFound(msgNotFound)
			}
			if output.Removed {
				return nil
			}
			if output.MaterializedAssetID == "" || output.ResourceID == "" {
				return Conflict("作品尚未保存完成，请稍后再试")
			}
			if output.MaterializedAssetID != localtask.MaterializedAssetID(taskID, outputIndex) {
				return Conflict("作品与任务结果不一致")
			}
			payload, err := localtask.EncodeOutputPayload(localtask.CanonicalOutput{OutputIndex: outputIndex, MediaType: output.MediaType, EffectKey: localtask.MaterializeEffectKey(taskID, outputIndex), Removed: true})
			if err != nil {
				return err
			}
			if err := repo.RemoveCreationOutput(userID, taskID, row.ID, output.MaterializedAssetID, output.ResourceID, payload, s.deps.now()); err != nil {
				if errors.Is(err, repository.ErrResourceCleanupStillReferenced) || errors.Is(err, repository.ErrCanvasHistoryResourceReferenced) {
					return Conflict("作品仍被作品、画布、任务或其他业务引用，请先解除引用")
				}
				return err
			}
			run.Revision++
			return nil
		}
		return kernel.NotFound("作品不存在或尚未保存")
	})
	return taskID, MapError(err)
}
