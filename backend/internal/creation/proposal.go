package creation

import (
	"encoding/json"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

func approveProposal(userID string, run *model.CreationRun, repo *repository.Repository, cmd Command, now time.Time) (bool, error) {
	if cmd.Revision != run.Revision || cmd.ProposalVersion <= 0 {
		return false, repository.ErrCreationConflict
	}
	if err := ValidateOps(cmd.Ops); err != nil {
		return false, err
	}
	if err := ValidateJSON(cmd.Proposal); err != nil {
		return false, err
	}
	if err := verifyProposalAssets(repo, userID, cmd.Ops); err != nil {
		return false, err
	}
	hash := Hash([]any{cmd.Proposal, cmd.Ops})
	if cmd.ProposalVersion <= run.ApprovedProposalVersion {
		if cmd.ProposalVersion == run.ApprovedProposalVersion && hash == run.ApprovedProposalHash {
			return true, nil
		}
		return false, repository.ErrCreationConflict
	}
	if err := repo.RevokeCreationSubmissions(run.ID); err != nil {
		return false, err
	}
	baseline, err := readProposalBaseline(repo, userID, run.CanvasID, cmd.Ops)
	if err != nil {
		return false, err
	}
	raw, err := json.Marshal(cmd.Ops)
	if err != nil {
		return false, err
	}
	run.ApprovedOperationsJSON = string(raw)
	run.ApprovedProposalVersion = cmd.ProposalVersion
	run.ApprovedProposalHash = hash
	run.ApprovedAt = &now
	run.ApprovedCanvasJSON = baseline
	return false, nil
}

func verifyProposalAssets(repo *repository.Repository, userID string, ops []CanvasOp) error {
	for _, op := range ops {
		key := stringValue(op.Metadata["storageKey"])
		if key == "" {
			continue
		}
		resourceID, ok := strings.CutPrefix(key, "resource:")
		if !ok {
			return kernel.BadAuthRequest("已有素材必须来自当前账号资源库")
		}
		resource, err := repo.ResourceForUser(userID, resourceID)
		if err != nil {
			return err
		}
		if resource.Status != model.ResourceStatusReady {
			return kernel.BadAuthRequest("已有素材尚未就绪")
		}
	}
	return nil
}

func readProposalBaseline(repo *repository.Repository, userID, canvasID string, ops []CanvasOp) (string, error) {
	if canvasID == "" {
		return "", nil
	}
	canvas, err := repo.CanvasProjectForUser(userID, canvasID)
	if err != nil {
		return "", err
	}
	return ApprovalBaseline(canvas.PayloadJSON, ops)
}

func invalidateProposal(run *model.CreationRun, repo *repository.Repository, cmd Command) error {
	if cmd.Revision != run.Revision {
		return repository.ErrCreationConflict
	}
	if err := repo.RevokeCreationSubmissions(run.ID); err != nil {
		return err
	}
	run.ApprovedAt = nil
	run.ApprovedProposalHash = ""
	run.ApprovedOperationsJSON = ""
	run.ApprovedCanvasJSON = ""
	return nil
}
