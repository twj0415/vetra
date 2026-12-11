package assistant

// 一轮助手对话的权限与偏好取值。与 web/src/constants/assistant.ts、agent-host/agent-config.mjs
// 一致，web/test/assistant-config-contract.test.ts 校验三处相同；新增取值必须三处同时修改。
const (
	PermissionReadOnly   = "read-only"
	PermissionCanvas     = "canvas"
	PermissionFullAccess = "full-access"

	DefaultThinkingLevel = "low"
	DefaultSkillLoading  = "auto"
)

var (
	PermissionModes   = []string{PermissionReadOnly, PermissionCanvas, PermissionFullAccess}
	ThinkingLevels    = []string{"off", "minimal", "low", "medium", "high"}
	SkillLoadingModes = []string{"auto", "manual"}
	// default 按偏好加载技能，disabled 本轮不用技能，explicit 只用本轮选中的技能。
	SkillModes = []string{"default", "disabled", "explicit"}
)
