package canvas

import (
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"strings"

	"infinite-canvas/backend/internal/kernel"

	"gorm.io/gorm"
)

// CommitUserCanvasDocument 对现有画布应用带原值的字段修改，或按版本提交顶层文档覆盖。
// 画布身份、版本和视口由服务端管理。
func (s *Service) CommitUserCanvasDocument(userID, canvasID string, expectedRevision int64, document json.RawMessage, changes ...CanvasFieldChange) (UserDataSummary, json.RawMessage, error) {
	canvasID = strings.TrimSpace(canvasID)
	if canvasID == "" {
		return UserDataSummary{}, nil, kernel.BadAuthRequest("画布 ID 必填")
	}
	if expectedRevision < 0 {
		return UserDataSummary{}, nil, kernel.BadAuthRequest("画布版本无效")
	}
	existing, err := s.repo.CanvasProjectForUser(userID, canvasID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return UserDataSummary{}, nil, kernel.NewAppError(http.StatusNotFound, "画布不存在或无权访问")
	}
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	current, err := canvasProjectPayload(*existing)
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	var merged json.RawMessage
	if changes == nil {
		merged, err = mergeCanvasDocumentOverlay(current, document, canvasID, expectedRevision)
	} else if expectedRevision > existing.Revision {
		return UserDataSummary{}, nil, canvasRevisionConflict()
	} else {
		merged, err = applyCanvasFieldChanges(current, changes, existing.Revision)
	}
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	merged, err = reconcileStoryboardDocument(current, merged)
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	summary, err := s.UpsertUserCanvasProject(userID, merged)
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	after, err := s.UserCanvasProject(userID, canvasID)
	if err != nil {
		return UserDataSummary{}, nil, err
	}
	return summary, after, nil
}

func mergeCanvasDocumentOverlay(current, overlay json.RawMessage, canvasID string, expectedRevision int64) (json.RawMessage, error) {
	base := map[string]json.RawMessage{}
	if len(current) > 0 {
		if err := json.Unmarshal(current, &base); err != nil {
			return nil, kernel.BadAuthRequest("画布数据格式错误")
		}
	}
	fields, err := editableCanvasFields(overlay)
	if err != nil {
		return nil, err
	}

	idJSON, err := json.Marshal(canvasID)
	if err != nil {
		return nil, err
	}
	revJSON, err := json.Marshal(expectedRevision)
	if err != nil {
		return nil, err
	}
	maps.Copy(base, fields)
	base["id"] = idJSON
	base["revision"] = revJSON
	delete(base, "remoteContentHash")
	return json.Marshal(base)
}

func editableCanvasFields(overlay json.RawMessage) (map[string]json.RawMessage, error) {
	if len(overlay) == 0 || strings.TrimSpace(string(overlay)) == "null" {
		return nil, kernel.BadAuthRequest("画布文档必填")
	}
	var patch map[string]json.RawMessage
	if err := json.Unmarshal(overlay, &patch); err != nil {
		return nil, kernel.BadAuthRequest("画布文档格式错误")
	}
	if patch == nil {
		return nil, kernel.BadAuthRequest("画布文档格式错误")
	}
	for _, key := range [...]string{"id", "revision", "remoteContentHash", "viewport"} {
		delete(patch, key)
	}
	return patch, nil
}
