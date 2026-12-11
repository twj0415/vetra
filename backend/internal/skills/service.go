package skills

import (
	"infinite-canvas/backend/internal/outbound"
	"infinite-canvas/backend/internal/repository"
	"net/http"
	"time"
)

// Service 是技能域入口，管理本地技能内容、包与版本。
type Service struct {
	repo         *repository.Repository
	dataDir      string
	githubClient *http.Client
}

func New(repo *repository.Repository, dataDir string) *Service {
	return &Service{repo: repo, dataDir: dataDir, githubClient: outbound.OutboundHTTPClient(30 * time.Second)}
}
