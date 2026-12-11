package app

import "infinite-canvas/backend/internal/eagle"

type EagleLibrary = eagle.Library

func (s *Service) eagleClient() *eagle.Client {
	return eagle.New()
}

func (s *Service) EagleLibrary(rawBaseURL string) (*EagleLibrary, error) {
	return s.eagleClient().Library(rawBaseURL)
}
