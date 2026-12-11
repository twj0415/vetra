package taskbinding

import (
	"slices"
	"strings"

	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
)

type deliveredMedia struct {
	assetID  string
	resource *model.Resource
	kind     string
}

func readDeliveredMedia(ports OutputReads, userID, taskID string, outputIndex int, destination string) (deliveredMedia, error) {
	outputs, err := ports.GenerationOutputs(taskID)
	if err != nil {
		return deliveredMedia{}, mapPortError(err)
	}
	position := slices.IndexFunc(outputs, func(output localtask.CanonicalOutput) bool {
		return output.OutputIndex == outputIndex
	})
	if position < 0 {
		return deliveredMedia{}, deliveryPrecondition("output_not_ready", "任务产物尚未交付", destination)
	}

	output := outputs[position]
	assetID := strings.TrimSpace(output.MaterializedAssetID)
	resourceID := strings.TrimSpace(output.ResourceID)
	if code := output.MaterializationErrorCode; assetID == "" && strings.TrimSpace(code) != "" {
		return deliveredMedia{}, deliveryPrecondition(code, "任务产物不可用", destination)
	}
	if assetID == "" || resourceID == "" {
		return deliveredMedia{}, deliveryPrecondition("output_not_ready", "任务产物尚未就绪", destination)
	}

	resource, err := ports.OwnedReadyResource(userID, output.ResourceID)
	if err != nil {
		return deliveredMedia{}, mapPortError(err)
	}
	if resource == nil || strings.TrimSpace(resource.ID) == "" || resource.Status != model.ResourceStatusReady {
		return deliveredMedia{}, deliveryPrecondition("resource_not_ready", "任务资源未就绪", destination)
	}
	if strings.TrimSpace(resource.UserID) != userID {
		return deliveredMedia{}, forbidden("resource_foreign", "任务资源不属于当前用户")
	}
	if strings.TrimSpace(resource.ID) != resourceID {
		return deliveredMedia{}, deliveryPrecondition("resource_mismatch", "任务资源与产物记录不一致", destination)
	}

	asset, err := ports.OwnedAsset(userID, output.MaterializedAssetID)
	if err != nil {
		return deliveredMedia{}, mapPortError(err)
	}
	if asset == nil || strings.TrimSpace(asset.ID) == "" {
		return deliveredMedia{}, deliveryPrecondition("output_not_ready", "任务素材尚未就绪", destination)
	}
	if strings.TrimSpace(asset.UserID) != userID {
		return deliveredMedia{}, forbidden("asset_foreign", "任务素材不属于当前用户")
	}
	if assetResourceID(asset) != resourceID {
		return deliveredMedia{}, deliveryPrecondition("resource_mismatch", "任务素材未指向本次产物资源", destination)
	}

	kind := strings.TrimSpace(output.MediaType)
	if kind == "" {
		kind = strings.TrimSpace(resource.Kind)
	}
	return deliveredMedia{assetID: output.MaterializedAssetID, resource: resource, kind: kind}, nil
}

func deliveryPrecondition(code, message, destination string) error {
	return precondition(code, message+"，不能绑定到"+destination)
}
