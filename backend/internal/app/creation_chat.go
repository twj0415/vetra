package app

import (
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

func (s *Service) creationChatDomain(repo *repository.Repository) *creation.Service {
	return creation.New(repo, creation.Dependencies{Tasks: creationTasksAdapter{s}, Secrets: creationSecretsAdapter{s}, Quota: creationQuotaAdapter{s}, Kinds: creationKindsAdapter{}})
}
func (s *Service) CreationChatDrafts(userID, id string, beforeID ...string) ([]creation.Detail, error) {
	details, err := s.creationChatDomain(s.repo).ChatDrafts(userID, id, beforeID...)
	if err != nil {
		return nil, err
	}
	for index := range details {
		if _, err := s.projectCreationTasks(userID, &details[index]); err != nil {
			return nil, err
		}
	}
	return details, nil
}
func (s *Service) GenerateCreationChat(userID, id string, cmd creation.ChatGeneration) (*creation.Detail, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	return s.creationChatDomain(s.repo).GenerateChat(userID, id, cmd)
}
func (s *Service) CreationChatGenerationReceipt(userID, id, requestID string) (*creation.Detail, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	detail, err := s.creationChatDomain(s.repo).ChatGenerationReceipt(userID, id, requestID)
	if err != nil {
		return nil, err
	}
	return s.projectCreationTasks(userID, detail)
}
func (s *Service) ResolveCreationChatGeneration(userID, id, requestID string) (*creation.Detail, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	return s.creationChatDomain(s.repo).ResolveChatGeneration(userID, id, requestID)
}
func (s *Service) PrepareCreationChat(userID, id string, cmd creation.ChatApproval) (map[string]any, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	return s.creationChatDomain(s.repo).PrepareChat(userID, id, cmd)
}
func (s *Service) CancelCreationChat(userID, id string, revision int64) (*creation.Detail, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	return s.creationChatDomain(s.repo).CancelChat(userID, id, revision)
}
func (s *Service) ConfirmCreationChat(userID, id string, cmd creation.ChatApproval) ([]*model.Task, error) {
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	tasks, err := s.creationChatDomain(s.repo).ConfirmChat(userID, id, cmd)
	if err != nil {
		return nil, err
	}
	for index := range tasks {
		tasks[index] = taskForOutput(*tasks[index])
	}
	return tasks, nil
}
func (s *operationSession) SaveCreationChatDraft(userID, turnID, operationID string, draft creation.ChatDraft) (*creation.Detail, error) {
	return s.service.creationChatDomain(s.repo).SaveChatDraft(userID, turnID, operationID, draft)
}
func (s *operationSession) CreationChatDrafts(userID, id string) ([]creation.Detail, error) {
	return s.service.creationChatDomain(s.repo).ChatDrafts(userID, id)
}
