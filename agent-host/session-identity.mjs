function normalizeIdentityPart(value) {
  return String(value || '').trim();
}

export function toolOperationId(prefix, toolCallId, fallback) {
  const sessionPart = normalizeIdentityPart(prefix);
  const callPart = normalizeIdentityPart(toolCallId) || normalizeIdentityPart(fallback);
  return [sessionPart, callPart].join(':');
}
