import { estimateContextTokens } from '@earendil-works/pi-ai/utils/estimate';

// Calibrate the active prefix with its latest applicable response, then estimate
// newer messages. Session spend and summarizer calls are not active context.
export function contextUsage(view, model, sessionId) {
  if (!model?.contextWindow) return null;
  const messages = view.messages || [];
  const used = messages.length ? estimateContextTokens(messages).tokens : null;
  return { sessionId, modelId: model.id, contextWindow: model.contextWindow,
    usedTokens: Number.isFinite(used) ? Math.max(0, Math.ceil(used)) : null,
    outputReserveTokens: model.maxTokens, estimated: true };
}
