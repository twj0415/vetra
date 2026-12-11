package app

import (
	"infinite-canvas/backend/internal/inspiration"
)

type (
	InspirationRequest = inspiration.Request
	InspirationImage   = inspiration.Image
	InspirationView    = inspiration.View
)

func (s *Service) inspirationDomain() *inspiration.Service {
	if s == nil {
		return inspiration.New(nil)
	}
	if s.inspirations != nil {
		return s.inspirations
	}
	return inspiration.New(s.repo)
}

func (s *Service) ListInspirations(userID string) ([]InspirationView, error) {
	return s.inspirationDomain().List(userID)
}

func (s *Service) CreateInspiration(userID string, req InspirationRequest) (InspirationView, error) {
	return s.inspirationDomain().Create(userID, req)
}

func (s *Service) UpdateInspiration(userID string, id string, req InspirationRequest) (InspirationView, error) {
	return s.inspirationDomain().Update(userID, id, req)
}

func (s *Service) DeleteInspiration(userID string, id string) error {
	return s.inspirationDomain().Delete(userID, id)
}
