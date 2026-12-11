import { createHash } from 'node:crypto';
import { CONTEXT_COMPILER_VERSION, CONTEXT_POLICY_VERSION, contextError, requireContextSource } from './context-policy.mjs';
import { PERMISSION_MODES } from './agent-config.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function contextDigest(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(canonical(value))).digest('hex');
}

export function compileContext({ profile, permissionMode, phase = 'chat', sections, intentEpoch = 0 }) {
  if (!['creation', 'canvas'].includes(profile) || !['chat', 'generation-preparation'].includes(phase)
    || !PERMISSION_MODES.includes(permissionMode)
    || !Array.isArray(sections) || !Number.isSafeInteger(intentEpoch) || intentEpoch < 0) {
    throw contextError('context_policy_invalid', 'Unsupported context profile or phase');
  }
  const seen = new Set();
  const validated = sections.map(section => {
    if (!section || typeof section.source !== 'string' || !section.source || seen.has(section.source)) {
      throw contextError('context_policy_invalid', 'Context source identities must be unique');
    }
    seen.add(section.source);
    return requireContextSource(section.source, section.content);
  });
  for (const required of ['entry', 'permission']) {
    if (!seen.has(required)) throw contextError('context_required_source_missing', `Required context source is missing: ${required}`);
  }
  const instructions = validated.map(section => section.content).join('\n');
  const sources = validated.map(section => ({ source: section.source, bytes: Buffer.byteLength(section.content), digest: contextDigest(section.content) }));
  const manifest = {
    compilerVersion: CONTEXT_COMPILER_VERSION,
    policyVersion: CONTEXT_POLICY_VERSION,
    profile,
    permissionMode,
    phase,
    intentEpoch,
    sources,
    instructionsDigest: contextDigest(instructions),
  };
  return { instructions, sources, manifest: { ...manifest, digest: contextDigest(manifest) } };
}
