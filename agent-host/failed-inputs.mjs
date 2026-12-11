// A turn that failed upstream (rate limit, queue full, timeout) leaves its user
// input in the official transcript without an answer. Sent as-is, the next
// request makes the model answer every stale input at once, and a retry puts
// the same input in front of the model twice. Only the request is projected;
// the official transcript and the source anchors stay untouched.
import { sourceText } from './context-continuity.mjs';

export const FAILED_INPUT_NOTE = '[这条消息当时因服务异常没有得到回复，仅作上下文；以用户最新消息为准，不要单独回答它]';

const text = message => sourceText(message?.content).trim();
const turnText = turn => sourceText(turn?.retryInput?.submittedContent || turn?.retryInput?.content).trim();
const unanswered = turn => Boolean(turn?.error) && !turn.cancelled && !String(turn.reply || '').trim();

/**
 * Inputs of settled turns that once failed without any answer, mapped to
 * whether the latest turn carrying the same input is still unanswered.
 */
export function failedInputTexts(turns = []) {
  const failed = new Map();
  for (const turn of turns || []) {
    const value = turnText(turn);
    if (!value) continue;
    if (unanswered(turn)) failed.set(value, true);
    else if (failed.has(value)) failed.set(value, false);
  }
  return failed;
}

export function projectFailedInputs(messages, { failedTexts = new Map(), activeText = '' } = {}) {
  if (!failedTexts.size || !Array.isArray(messages)) return messages;
  // The running turn starts at the last copy of its own input; a retry of a
  // failed turn therefore keeps its own copy and drops the stale one.
  let start = messages.length;
  if (activeText) for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.role === 'user' && text(messages[index]) === activeText) { start = index; break; }
  }
  let changed = false;
  const projected = [];
  messages.forEach((message, index) => {
    const value = message?.role === 'user' && index < start ? text(message) : '';
    if (!value || !failedTexts.has(value)) { projected.push(message); return; }
    // An older copy of an input that was sent again is stale either way.
    if (messages.slice(index + 1).some(later => later?.role === 'user' && text(later) === value)) { changed = true; return; }
    // The last copy stays plain once a retry of it was answered.
    if (!failedTexts.get(value)) { projected.push(message); return; }
    changed = true;
    const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    projected.push({ ...message, content: [{ type: 'text', text: FAILED_INPUT_NOTE }, ...content] });
  });
  return changed ? projected : messages;
}
