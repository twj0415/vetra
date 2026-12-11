package project

import "infinite-canvas/backend/internal/repository"

func projectWrite[T any](s *Service, _ string, run func(*Service) (T, error)) (T, error) {
	var result T
	err := s.repo.Transaction(func(tx *repository.Repository) error {
		bound := New(tx)
		bound.writeBound = true
		var err error
		result, err = run(bound)
		return err
	})
	return result, err
}
