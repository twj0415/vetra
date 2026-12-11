// Host-performed steps the model never calls as tools: pre-reading attached
// images/files, handing video/audio over by reference and expanding user-selected
// skills. They precede the model's own tool calls, so they are prepended to the
// turn's public content parts.
// Only a display name, outcome and a fixed note leave the host; ids and contents never do.

const TOOL = {
  image: 'host_image_read', file: 'host_document_read', skill: 'host_skill_load',
  file_skipped: 'host_document_skip', video: 'host_video_attach', audio: 'host_audio_attach',
};
const NOTE = {
  file_skipped: '已达到本轮读取上限，需要时助手会再读取',
  video: '需要时由助手查看', audio: '需要时由助手收听',
};

const clip = (value, max = 32) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export function hostAction(kind, name, state = 'completed') {
  return { kind, name: clip(name), state };
}

export function hostActionParts(actions) {
  if (!Array.isArray(actions)) return [];
  return actions.filter(action => TOOL[action?.kind]).map((action, index) => ({
    type: 'tool', id: `host:${index}`, toolCallId: `host:${index}`, toolName: TOOL[action.kind],
    ...(action.name ? { subject: `《${action.name}》` } : {}),
    ...(NOTE[action.kind] && action.state !== 'running' ? { note: NOTE[action.kind] } : {}),
    // running only appears in live frames while the host is still reading; stored actions are final.
    state: ['completed', 'failed', 'running'].includes(action.state) ? action.state : 'interrupted',
  }));
}
