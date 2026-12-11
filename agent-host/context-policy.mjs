export const CONTEXT_POLICY_VERSION = '1';
export const CONTEXT_COMPILER_VERSION = '1';

export function contextError(reason, message) {
  return Object.assign(new Error(message), { reason });
}

export function requireContextSource(source, content) {
  if (typeof content !== 'string' || !content.trim()) {
    throw contextError('context_required_source_missing', `Required context source is missing: ${source}`);
  }
  return { source, content };
}
