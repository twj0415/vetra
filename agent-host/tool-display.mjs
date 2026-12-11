// Deterministic, display-only subjects for tool rows ("《第一集剧本》", "3 个节点").
// Only whitelisted, short fields leave the host; raw arguments never do.

const clip = (value, max = 32) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const titled = value => { const text = clip(value); return text ? `《${text}》` : ''; };
const count = (value, unit) => Array.isArray(value) && value.length ? `${value.length} ${unit}` : '';
const key = name => String(name || '').replace(/[._-]/g, '').toLowerCase();

const MEDIA_MODE = { frames: '画面截图', video: '视频片段', audio: '音频片段' };

/**
 * @param {string} name official tool name
 * @param {unknown} args possibly partial while the call streams
 * @param {{ skillName?: (id: string) => string | undefined }} [context]
 */
export function toolSubject(name, args, context = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '';
  const tool = key(name);
  if (tool === 'skillload' || tool === 'skilluse') {
    const id = typeof args.id === 'string' ? args.id : '';
    return id ? titled(context.skillName?.(id) || '') : '';
  }
  if (tool === 'professionalload') return '';
  if (tool === 'skillfile' && typeof args.path === 'string') {
    const segments = args.path.split('/');
    if (segments[0] === 'references' && segments.every(segment => segment && segment !== '.' && segment !== '..' && !/[:\\]/.test(segment))) {
      return clip(segments.slice(-2).join('/'), 64);
    }
  }
  if (tool === 'documentread') return titled(args.name);
  if (tool === 'mediainspect') return MEDIA_MODE[args.mode] || '';
  if (tool === 'creationdraftupsert') {
    const kind = args.kind === 'video' ? '视频' : args.kind === 'image' ? '图片' : '';
    if (!kind) return '';
    const total = Number.isInteger(args.count) && args.count > 1 ? ` · ${args.count} ${kind === '视频' ? '条' : '张'}` : '';
    return `${kind}草稿${total}`;
  }
  if (tool === 'generationpropose') return args.kind === 'video' ? '视频' : args.kind === 'image' ? '图片' : '';
  if (tool === 'canvasnodecreate') return typeof args.title === 'string' ? titled(args.title) : '';
  if (tool === 'canvasdocumentscreate') return count(args.documents, '份文档');
  if (tool === 'canvasnodescreate' && Array.isArray(args.nodes) &&
      args.nodes.every(node => node && typeof node === 'object' && !Array.isArray(node))) {
    return count(args.nodes, '个节点');
  }
  if (tool === 'canvasscriptrowsappend') return count(args.rows, '行分镜');
  if (tool === 'canvasgenerationpropose') return count(args.nodeIds, '个节点');
  return '';
}

// One short, whitelisted outcome line under a finished tool row ("找到 3 个技能").
// Reads only counts/flags from the backend envelope; result bodies never leave the host.
function envelope(message) {
  const text = message?.content?.find?.(part => part?.type === 'text')?.text;
  if (typeof text !== 'string' || text.length > 512 * 1024) return null;
  try { const data = JSON.parse(text); return data && typeof data === 'object' ? data.result ?? null : null; } catch { return null; }
}

/** @param {string} name official tool name @param {any} message toolResult message */
export function toolOutcome(name, message) {
  if (!message) return '';
  const tool = key(name);
  if (message.isError === true) {
    // Only a fixed sentence for a known reason; the error text itself never leaves the host.
    const text = message.content?.find?.(part => part?.type === 'text')?.text;
    if (typeof text !== 'string') return '';
    if ((tool === 'skillload' || tool === 'skillget') && /\bskill_(unavailable|not_common)\b/.test(text)) return '当前可用技能中没有找到这个技能';
    const reason = /^(?:\[error\] )?([a-z_]+):/m.exec(text)?.[1];
    if (tool.startsWith('canvas')) {
      if ((tool === 'canvasnodecreate' || tool === 'canvasnodescreate') &&
          /^(?:\[error\] )?Validation failed for tool "canvas_nodes?_create":/m.test(text)) {
        return '节点参数格式有误，本次未写入';
      }
      if (tool === 'canvasdocumentscreate' &&
          /Validation failed for tool "canvas_documents_create"|须以一级标题（# 标题）开头/.test(text)) {
        return '请检查文档格式和一级标题，本次未写入';
      }
      if (reason === 'revision_conflict' || reason === 'stale_revision') return '画布已有其他修改，已保留当前内容';
      if (reason === 'node_field_conflict_already_reported') return '该字段已有冲突，本轮跳过重复写入';
      if (reason === 'unsupported_node_type') return '当前画布不支持直接创建这种节点';
    }
    if (tool === 'mediainspect' && reason === 'media_resource_required') return '找到多个素材，需要先确定要读取哪一个';
    return '';
  }
  const result = envelope(message);
  if (!result || typeof result !== 'object') return '';
  if (tool === 'skillcatalog') {
    const total = Number.isSafeInteger(result.total) ? result.total : Array.isArray(result.skills) ? result.skills.length : -1;
    if (total < 0) return '';
    return total ? `找到 ${total} 个技能` : '没有找到可用技能';
  }
  if (tool === 'documentread' && result.truncated === true) return '内容较长，只读取了前一部分';
  return '';
}
