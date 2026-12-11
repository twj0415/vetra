package providerpreset

import "strings"

func SeedreamImageProtocol(protocol string) bool {
	return protocol == "openai-image" || protocol == "volcengine-ark-image" || protocol == "volcengine-ark-agent-plan-image"
}

func SeedreamFamily(model string) string {
	model = strings.ToLower(strings.TrimSpace(model))
	for _, item := range []struct{ prefix, family string }{{"doubao-seedream-5-0-pro-", "pro"}, {"dola-seedream-5-0-pro-", "pro"}, {"doubao-seedream-5-0-flash-", "flash"}, {"dola-seedream-5-0-flash-", "flash"}, {"seedream-5-0-", "lite"}, {"seedream-4-5-", "4.5"}, {"seedream-4-0-", "4.0"}} {
		if strings.HasPrefix(model, item.prefix) {
			return item.family
		}
	}
	return ""
}
