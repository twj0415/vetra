package app

import "infinite-canvas/backend/internal/model"

func (s *Service) cleanupDetachedResources() {
	s.resourceDomain().CleanupDetachedResources()
}

func (s *Service) cleanupDetachedUserResources(userID string, candidates []model.Resource) error {
	return s.resourceDomain().CleanupDetachedUserResources(userID, candidates)
}

func (s *Service) cleanupExpiredArchivedAssets() {
	s.resourceDomain().CleanupExpiredArchivedAssets()
}

func (s *Service) drainResourceDeletionJobs(limit int) {
	s.resourceDomain().DrainDeletionJobs(limit)
}
