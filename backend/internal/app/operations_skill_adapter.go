package app

import "infinite-canvas/backend/internal/skills"

func (s *operationSession) RecordAgentSkillRead(userID, turnID string, pin skills.Pin) error {
	return s.service.assistantTurnsOrInit().RecordSkillRead(userID, turnID, pin)
}

func (s *Service) ValidateAgentSkills(userID string, pins []skills.Pin) ([]skills.Pin, error) {
	return s.skillDomain().ValidateAgentSkills(userID, pins)
}
func (s *operationSession) AgentSkillVersion(userID string, pin skills.Pin) (*skills.AgentResource, error) {
	return s.service.skillDomain().AgentVersion(userID, pin)
}
func (s *operationSession) AgentSkillFile(userID string, pin skills.Pin, path string) (*skills.AgentFile, error) {
	return s.service.skillDomain().AgentFile(userID, pin, path)
}
func (s *Service) AgentSkillCatalog(userID string) ([]skills.AgentCatalogItem, error) {
	return s.skillDomain().AgentCatalog(userID)
}
func (s *operationSession) AgentSkillCatalog(userID string) ([]skills.AgentCatalogItem, error) {
	return s.service.skillDomain().AgentCatalog(userID)
}

func (s *Service) AgentAvailableSkillCatalog(userID string) ([]skills.AgentCatalogItem, error) {
	return s.skillDomain().AvailableAgentCatalog(userID)
}
func (s *operationSession) AgentAvailableSkillCatalog(userID string) ([]skills.AgentCatalogItem, error) {
	return s.service.skillDomain().AvailableAgentCatalog(userID)
}
