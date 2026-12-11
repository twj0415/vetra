package contextcontract

// ProjectRules is the explicitly saved project style snapshot, projected without
// provider configuration, URLs or mutable global preferences.
type ProjectRules struct {
	ProjectID            string   `json:"projectId"`
	ProjectRevision      int64    `json:"projectRevision"`
	ProfileRevision      int      `json:"profileRevision"`
	Hash                 string   `json:"hash"`
	AspectRatio          string   `json:"aspectRatio"`
	Prompt               string   `json:"prompt"`
	NegativePrompt       string   `json:"negativePrompt"`
	ReferenceResourceIDs []string `json:"referenceResourceIds"`
}
