// A text-mode generation proposal: display data only. It never admits a task;
// the composer loads it and the user presses 生成 through the normal path.
// `options` carries intent (ratio, quality tier, seconds, GIF) rather than model
// values; the web maps it onto the selected model's capabilities on click.
// GIF is an image output format (e.g. output_format=gif), never a video.
export const PROPOSAL_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'];
export const PROPOSAL_QUALITIES = ['standard', 'high', 'max'];
// Same bounds as the image GIF settings in the web and the backend contract.
export const PROPOSAL_GIF_FRAMES = { min: 2, max: 16 };
export const PROPOSAL_GIF_FRAME_DURATION_MS = { min: 20, max: 2000 };

export const GENERATION_PROPOSE_PARAMETERS = { type: 'object', additionalProperties: false, properties: {
  kind: { type: 'string', enum: ['image', 'video'] },
  title: { type: 'string', minLength: 1, maxLength: 60 },
  prompt: { type: 'string', minLength: 1, maxLength: 4000 },
  options: { type: 'object', additionalProperties: false, description: '可选的生成参数建议，只填用户明确要求或用途确实决定的项，其余留空沿用用户当前设置。', properties: {
    aspectRatio: { type: 'string', enum: PROPOSAL_RATIOS, description: '画面比例；gif 方案不填，动图帧尺寸由模型决定' },
    quality: { type: 'string', enum: PROPOSAL_QUALITIES, description: '清晰度档位：standard 标准，high 高清，max 当前模型最高档' },
    seconds: { type: 'integer', minimum: 1, maximum: 60, description: '视频时长（秒），仅 video 使用' },
    gif: { type: 'boolean', description: '仅 image 使用：true 表示生成循环播放的 GIF 动图。GIF 是图片输出格式，由图片模型直接生成，不需要视频' },
    frameCount: { type: 'integer', minimum: PROPOSAL_GIF_FRAMES.min, maximum: PROPOSAL_GIF_FRAMES.max, description: 'GIF 帧数，仅 gif 为 true 时使用' },
    frameDurationMs: { type: 'integer', minimum: PROPOSAL_GIF_FRAME_DURATION_MS.min, maximum: PROPOSAL_GIF_FRAME_DURATION_MS.max, description: 'GIF 每帧时长（毫秒），仅 gif 为 true 时使用' },
  } },
}, required: ['kind', 'title', 'prompt'] };

const fail = reason => Object.assign(new Error(reason), { reason });
const inRange = (value, range) => Number.isInteger(value) && value >= range.min && value <= range.max;

function proposalOptions(kind, value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw fail('invalid_generation_proposal');
  const { aspectRatio, quality, seconds, gif, frameCount, frameDurationMs, ...rest } = value;
  if (Object.keys(rest).length) throw fail('invalid_generation_proposal');
  if (aspectRatio !== undefined && !PROPOSAL_RATIOS.includes(aspectRatio)) throw fail('invalid_generation_proposal');
  if (quality !== undefined && !PROPOSAL_QUALITIES.includes(quality)) throw fail('invalid_generation_proposal');
  if (seconds !== undefined && (kind !== 'video' || !Number.isInteger(seconds) || seconds < 1 || seconds > 60)) throw fail('invalid_generation_proposal');
  if (gif !== undefined && (typeof gif !== 'boolean' || (gif && kind !== 'image'))) throw fail('invalid_generation_proposal');
  const animated = gif === true;
  if (frameCount !== undefined && (!animated || !inRange(frameCount, PROPOSAL_GIF_FRAMES))) throw fail('invalid_generation_proposal');
  if (frameDurationMs !== undefined && (!animated || !inRange(frameDurationMs, PROPOSAL_GIF_FRAME_DURATION_MS))) throw fail('invalid_generation_proposal');
  // A GIF's frame size is chosen by the model, so a ratio would only mislead the card; drop it.
  const options = { ...(aspectRatio && !animated ? { aspectRatio } : {}), ...(quality ? { quality } : {}), ...(seconds ? { seconds } : {}),
    ...(animated ? { gif: true } : {}), ...(frameCount ? { frameCount } : {}), ...(frameDurationMs ? { frameDurationMs } : {}) };
  return Object.keys(options).length ? options : undefined;
}

export function generationProposal(id, args) {
  const kind = args?.kind, title = typeof args?.title === 'string' ? args.title.trim() : '', prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : '';
  // JSON Schema maxLength counts code points; String#length counts UTF-16 units.
  if (!['image', 'video'].includes(kind) || !title || [...title].length > 60 || !prompt || [...prompt].length > 4000) throw fail('invalid_generation_proposal');
  const options = proposalOptions(kind, args.options);
  return { id: String(id), type: 'creation_generation', kind, title, prompt, ...(options ? { options } : {}) };
}
