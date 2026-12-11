package app

import (
	"context"
	"io"

	"infinite-canvas/backend/internal/operations"
)

func (s *operationSession) ValidateConversationMediaReference(userID, conversationID, resourceID string) error {
	outputs, err := s.service.CreationChatContextOutputs(userID, conversationID)
	if err != nil {
		return err
	}
	for _, output := range outputs {
		if output.ResourceID == resourceID {
			return nil
		}
	}
	return operations.PermissionDenied("media_not_referenced", "这个资源不是当前创作对话的有效生成结果")
}

func (s *operationSession) OpenMediaResource(ctx context.Context, userID, resourceID string) (io.ReadCloser, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if _, err := s.OwnedReadyResource(userID, resourceID); err != nil {
		return nil, err
	}
	_, reader, err := s.service.OpenResource(userID, resourceID)
	if err != nil {
		return nil, operations.PreconditionFailed("media_read_failed", "素材暂时无法读取", nil)
	}
	return reader, err
}

var _ operations.MediaSourceOpener = (*operationSession)(nil)
var _ operations.ConversationMediaResolver = (*operationSession)(nil)
