package repository

import "infinite-canvas/backend/internal/model"

// Origin follows persisted business bindings; creation images also use canvas_image.
func (r *Repository) RequestLogTaskOrigin(userID, taskID string) (string, error) {
	var task model.Task
	if err := r.db.Select("id", "user_id", "project_id", "creation_submission_id").Where("id = ? AND user_id = ?", taskID, userID).First(&task).Error; err != nil {
		return "", err
	}
	if task.CreationSubmissionID != nil && *task.CreationSubmissionID != "" {
		var run model.CreationRun
		err := r.db.Model(&model.CreationRun{}).Select("creation_runs.*").Joins("JOIN creation_submissions ON creation_submissions.run_id = creation_runs.id AND creation_submissions.user_id = creation_runs.user_id").Where("creation_submissions.id = ? AND creation_runs.user_id = ?", *task.CreationSubmissionID, userID).Take(&run).Error
		if err != nil {
			return "", err
		}
		if run.CanvasID != "" {
			return "canvas", nil
		}
		if run.ConversationID != "" {
			return "creation", nil
		}
	}
	if task.ProjectID != "" {
		if r.db.Migrator().HasTable(&model.CanvasProject{}) {
			var count int64
			if err := r.db.Model(&model.CanvasProject{}).Where("id = ? AND user_id = ?", task.ProjectID, userID).Count(&count).Error; err != nil {
				return "", err
			}
			if count > 0 {
				return "canvas", nil
			}
		}
		return "project", nil
	}
	return "", nil
}
