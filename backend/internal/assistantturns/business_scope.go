package assistantturns

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
)

// BusinessScope identifies conversation ownership, independently of tool permissions.
type BusinessScope struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

func (s BusinessScope) Valid() bool {
	if s.Kind == "canvas" && strings.HasPrefix(s.ID, "creation:") {
		return false
	}
	if (s.Kind != "canvas" && s.Kind != "creation") || strings.TrimSpace(s.ID) != s.ID || s.ID == "" || len(s.ID) > 80 {
		return false
	}
	for _, r := range s.ID {
		if r < 32 || r == 47 || r == 92 {
			return false
		}
	}
	return true
}

// RuntimeKey preserves existing canvas directories and namespaces creation by owner.
func (s BusinessScope) RuntimeKey(userID string) string {
	if s.Kind == "canvas" {
		return s.ID
	}
	raw, _ := json.Marshal([]string{userID, s.Kind, s.ID})
	sum := sha256.Sum256(raw)
	return "creation:" + hex.EncodeToString(sum[:])
}

func (r Record) BusinessScope() BusinessScope {
	if r.ScopeKind == "" {
		return BusinessScope{Kind: "canvas", ID: r.CanvasID}
	}
	return BusinessScope{Kind: r.ScopeKind, ID: r.ScopeID}
}
