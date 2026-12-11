package project

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"

	"infinite-canvas/backend/internal/assets"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"

	"gorm.io/gorm"
)

func (s *Service) RegisterTaskOutputFromTask(task model.Task, decryptedInputJSON string) error {
	if strings.TrimSpace(task.ProjectID) == "" || task.Status != model.TaskStatusSucceeded {
		return nil
	}
	if strings.TrimSpace(decryptedInputJSON) == "" {
		return nil
	}
	var input struct {
		DomainProjectID string         `json:"domainProjectId"`
		CanvasID        string         `json:"canvasId"`
		UnitID          string         `json:"unitId"`
		ShotID          string         `json:"shotId"`
		ShotRevisionID  string         `json:"shotRevisionId"`
		ArtifactType    string         `json:"artifactType"`
		AssetVersionID  string         `json:"assetVersionId"`
		ResourceID      string         `json:"resourceId"`
		MediaType       string         `json:"mediaType"`
		Role            string         `json:"role"`
		MetadataJSON    string         `json:"metadataJson"`
		Metadata        map[string]any `json:"metadata"`
	}
	if err := json.Unmarshal([]byte(decryptedInputJSON), &input); err != nil {
		return err
	}
	if input.Metadata != nil {
		if input.DomainProjectID == "" {
			input.DomainProjectID, _ = input.Metadata["domainProjectId"].(string)
		}
		if input.AssetVersionID == "" {
			input.AssetVersionID, _ = input.Metadata["assetVersionId"].(string)
		}
		if input.CanvasID == "" {
			input.CanvasID, _ = input.Metadata["canvasId"].(string)
		}
		if input.UnitID == "" {
			input.UnitID, _ = input.Metadata["unitId"].(string)
		}
		if input.ShotID == "" {
			input.ShotID, _ = input.Metadata["shotId"].(string)
		}
		if input.ShotRevisionID == "" {
			input.ShotRevisionID, _ = input.Metadata["shotRevisionId"].(string)
		}
		if input.ArtifactType == "" {
			input.ArtifactType, _ = input.Metadata["artifactType"].(string)
		}
		if input.ResourceID == "" {
			input.ResourceID, _ = input.Metadata["resourceId"].(string)
		}
		if input.MediaType == "" {
			input.MediaType, _ = input.Metadata["mediaType"].(string)
		}
		if input.Role == "" {
			input.Role, _ = input.Metadata["role"].(string)
		}
		if input.MetadataJSON == "" {
			if artifactMetadata, ok := input.Metadata["artifactMetadata"]; ok {
				if encoded, encodeErr := json.Marshal(artifactMetadata); encodeErr == nil {
					input.MetadataJSON = string(encoded)
				}
			}
		}
	}
	if strings.TrimSpace(input.ShotID) == "" && strings.TrimSpace(input.AssetVersionID) == "" {
		return nil
	}
	resourceID := strings.TrimSpace(input.ResourceID)
	mediaType := strings.TrimSpace(input.MediaType)
	if resourceID == "" {
		var resultMediaType string
		var err error
		resourceID, resultMediaType, err = s.taskOutputResource(task)
		if err != nil {
			return err
		}
		if mediaType == "" {
			mediaType = resultMediaType
		}
	}
	if resourceID == "" {
		return nil
	}
	if mediaType == "" {
		mediaType = taskOutputMediaType(task.Type)
	}
	projectID := strings.TrimSpace(input.DomainProjectID)
	canvasID := strings.TrimSpace(input.CanvasID)
	if task.ProjectID != projectID {
		if canvas, err := s.repo.CanvasProjectForUser(task.UserID, task.ProjectID); err == nil && canvas.ProjectID != "" {
			if projectID != "" && projectID != canvas.ProjectID {
				return gorm.ErrRecordNotFound
			}
			if canvasID != "" && canvasID != canvas.ID {
				return kernel.BadAuthRequest("任务画布与产物画布不一致")
			}
			projectID, canvasID = canvas.ProjectID, canvas.ID
		} else if projectID == "" {
			projectID = task.ProjectID
		} else {
			return gorm.ErrRecordNotFound
		}
	}
	if _, err := s.Active(task.UserID, projectID); err != nil {
		return err
	}
	resource, err := s.repo.ResourceForUser(task.UserID, resourceID)
	if err != nil {
		return err
	}
	if resource.Status != model.ResourceStatusReady {
		return kernel.BadAuthRequest("生成资源尚未就绪，无法登记作品素材")
	}
	role := strings.TrimSpace(input.Role)
	if role == "" {
		role = "output"
	}
	if !validShotAssetRole(role) {
		return kernel.BadAuthRequest("不支持的产物用途")
	}
	metadata := strings.TrimSpace(input.MetadataJSON)
	if metadata == "" {
		metadata = "{}"
	}
	if !json.Valid([]byte(metadata)) {
		return kernel.BadAuthRequest("产物元数据必须是有效 JSON")
	}

	now := time.Now()
	output := repository.ProjectTaskOutput{
		Link: model.ProductionTaskLink{
			ID: kernel.NewID(), TaskID: task.ID, ProjectID: projectID, CanvasID: canvasID, UnitID: strings.TrimSpace(input.UnitID),
			ShotID: strings.TrimSpace(input.ShotID), ArtifactType: strings.TrimSpace(input.ArtifactType), CreatedAt: now, UpdatedAt: now,
		},
		Representation: model.AssetRepresentation{
			ID: kernel.NewID(), TaskID: task.ID, AssetVersionID: strings.TrimSpace(input.AssetVersionID), ResourceID: resourceID,
			MediaType: mediaType, Role: role, MetadataJSON: metadata, CreatedAt: now,
		},
	}
	if output.Link.ShotID != "" {
		shot, err := s.repo.ShotForProject(projectID, output.Link.ShotID)
		if err != nil {
			return err
		}
		if output.Link.UnitID != "" && output.Link.UnitID != shot.UnitID {
			return kernel.BadAuthRequest("镜头不属于指定章节")
		}
		output.Link.UnitID = shot.UnitID
		if output.Link.ArtifactType == "" {
			output.Link.ArtifactType = "storyboard"
			if mediaType == "video" {
				output.Link.ArtifactType = "video"
			}
		}
		output.Artifact = &model.ShotArtifact{
			ID: kernel.NewID(), ProjectID: projectID, UnitID: shot.UnitID, ShotID: shot.ID,
			RevisionID: strings.TrimSpace(input.ShotRevisionID), TaskID: task.ID, Type: output.Link.ArtifactType,
			ResourceID: resourceID, MetadataJSON: metadata, CreatedAt: now, UpdatedAt: now,
		}
		if output.Representation.AssetVersionID == "" {
			output.Asset, err = s.generatedShotAsset(task, projectID, *shot, *resource, mediaType, now)
			if err != nil {
				return err
			}
			output.Representation.AssetVersionID = output.Asset.Version.ID
		}
	} else if strings.TrimSpace(input.ShotRevisionID) != "" {
		return kernel.BadAuthRequest("镜头版本缺少所属镜头")
	}
	return mapProjectWriteError(s.repo.RegisterProjectTaskOutput(task.UserID, output))
}

func (s *Service) generatedShotAsset(task model.Task, projectID string, shot model.Shot, resource model.Resource, mediaType string, now time.Time) (*repository.GeneratedProjectAsset, error) {
	assetID := GeneratedEntityID("asset", task.ID)
	versionID := GeneratedEntityID("version", task.ID)
	label := "图片"
	if mediaType == "video" {
		label = "视频"
	}
	title := strings.TrimSpace(shot.Title)
	if title == "" {
		title = "镜头产物"
	}
	title += " · " + label
	width := resource.Width
	height := resource.Height
	if width <= 0 {
		width = 1
	}
	if height <= 0 {
		height = 1
	}
	resourceURL := assets.FileURL(resource.ID)
	data := map[string]any{
		"storageKey": "resource:" + resource.ID,
		"mimeType":   resource.MimeType,
		"bytes":      resource.Size,
		"width":      width,
		"height":     height,
	}
	if mediaType == "image" {
		data["dataUrl"] = resourceURL
	} else {
		data["url"] = resourceURL
		if resource.DurationMs > 0 {
			data["durationMs"] = resource.DurationMs
		}
	}
	payload, _ := json.Marshal(map[string]any{
		"id": assetID, "kind": mediaType, "category": model.AssetCategoryMaterial, "status": model.AssetVersionStatusConfirmed,
		"primaryVersionId": versionID, "title": title, "coverUrl": resourceURL, "tags": []string{},
		"createdAt": now.UTC().Format(time.RFC3339Nano), "updatedAt": now.UTC().Format(time.RFC3339Nano),
		"data": data, "metadata": map[string]any{"source": "project-shot", "taskId": task.ID, "shotId": shot.ID, "projectIds": []string{projectID}},
	})
	asset := &model.Asset{ID: assetID, UserID: task.UserID, Kind: mediaType, Category: model.AssetCategoryMaterial, Status: model.AssetVersionStatusConfirmed, PrimaryVersionID: versionID, Title: title, PayloadJSON: string(payload), CreatedAt: now, UpdatedAt: now}
	version := &model.AssetVersion{ID: versionID, AssetID: assetID, Version: 1, Status: model.AssetVersionStatusConfirmed, DefinitionJSON: "{}", Prompt: task.Prompt, Note: "镜头生成产物", CreatedAt: now, UpdatedAt: now}
	folderID, err := s.resolveAssetFolderID(projectID, nil)
	if err != nil {
		return nil, err
	}
	position, err := s.repo.NextProjectAssetPosition(projectID, folderID)
	if err != nil {
		return nil, err
	}
	link := &model.ProjectAssetLink{ID: kernel.NewID(), ProjectID: projectID, AssetID: assetID, FolderID: folderID, Position: position, CreatedAt: now}
	return &repository.GeneratedProjectAsset{Asset: asset, Version: version, Link: link}, nil
}

// GeneratedEntityID keeps asset identities stable across task retries.
func GeneratedEntityID(namespace string, taskID string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(namespace) + ":" + strings.TrimSpace(taskID)))
	return hex.EncodeToString(sum[:16])
}

func (s *Service) taskOutputResource(task model.Task) (string, string, error) {
	outputs := localtask.CanonicalOutputs(task.ResultJSON, task.Type)
	if len(outputs) == 0 {
		id, mediaType := CanonicalTaskOutputResource(task.ResultJSON, task.Type)
		return id, mediaType, nil
	}
	output := outputs[0]
	if output.OutputIndex != 0 {
		return "", "", nil
	}
	if output.ResourceID != "" {
		return output.ResourceID, output.MediaType, nil
	}
	results, err := s.repo.GenerationOutputResults(task.ID)
	if err != nil {
		return "", "", err
	}
	for _, result := range results {
		if result.UserID != task.UserID || result.ID != localtask.OutputResultID(task.ID, 0) {
			continue
		}
		stored, err := localtask.DecodeOutputPayload(result.Payload)
		if err != nil {
			return "", "", err
		}
		if !stored.Removed && stored.OutputIndex == 0 {
			return stored.ResourceID, output.MediaType, nil
		}
	}
	return "", "", nil
}

func CanonicalTaskOutputResource(resultJSON string, taskType string) (string, string) {
	if strings.TrimSpace(resultJSON) == "" {
		return "", ""
	}
	var value any
	if json.Unmarshal([]byte(resultJSON), &value) != nil {
		return "", ""
	}
	return findTaskOutputResource(value, taskOutputMediaType(taskType))
}

func taskOutputMediaType(taskType string) string {
	if strings.Contains(strings.ToLower(taskType), "video") {
		return "video"
	}
	return "image"
}

func findTaskOutputResource(value any, mediaType string) (string, string) {
	switch item := value.(type) {
	case []any:
		for _, child := range item {
			if id, kind := findTaskOutputResource(child, mediaType); id != "" {
				return id, kind
			}
		}
	case map[string]any:
		for _, key := range []string{"resourceId", "storageKey", "url", "dataUrl", "resultUrl", "outputUrl"} {
			if raw, ok := item[key].(string); ok {
				text := strings.TrimSpace(raw)
				if strings.HasPrefix(text, "resource:") {
					return strings.TrimPrefix(text, "resource:"), mediaType
				}
				if id := assets.IDFromFileURL(text); id != "" {
					return id, mediaType
				}
			}
		}
		for _, child := range item {
			if id, kind := findTaskOutputResource(child, mediaType); id != "" {
				return id, kind
			}
		}
	}
	return "", ""
}
