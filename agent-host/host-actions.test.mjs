import { expect, test } from 'bun:test';
import { attachmentContent } from './attachment-content.mjs';
import { hostAction, hostActionParts } from './host-actions.mjs';

const image = { type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' };
const body = { canvasId: '', scope: { kind: 'creation', id: 'chat' }, message: '图片有什么',
  attachments: [{ kind: 'image', assetId: 'asset', resourceId: 'resource', name: '街景.png' }] };

test('a pre-read image becomes one visible host action, with no invented skill step', async () => {
  const actions = [];
  await attachmentContent(body, 'turn', async () => ({ result: { content: [image], source: { version: 'v' } } }), actions);
  expect(actions).toEqual([{ kind: 'image', name: '街景.png', state: 'completed' }]);
  expect(hostActionParts(actions)).toEqual([{ type: 'tool', id: 'host:0', toolCallId: 'host:0', toolName: 'host_image_read', subject: '《街景.png》', state: 'completed' }]);
});

test('one unreadable attachment is recorded as failed and the turn continues', async () => {
  const actions = [];
  const content = await attachmentContent(body, 'turn', async () => { throw Object.assign(new Error('boom'), { reason: 'media_not_referenced' }); }, actions);
  expect(actions).toEqual([{ kind: 'image', name: '街景.png', state: 'failed' }]);
  expect(content.at(-1).text).toContain('街景.png 未能读取');
  expect(content.some(part => part.type === 'image')).toBe(false);
});

test('a service-wide failure still stops the turn after recording the failed step', async () => {
  const actions = [];
  const error = Object.assign(new Error('down'), { reason: 'ops_unreachable' });
  await expect(attachmentContent(body, 'turn', async () => { throw error; }, actions)).rejects.toBe(error);
  expect(actions).toEqual([{ kind: 'image', name: '街景.png', state: 'failed' }]);
});

test('skipped files and referenced video/audio become visible steps with fixed notes', async () => {
  const actions = [];
  const big = '字'.repeat(70000);
  await attachmentContent({ message: '看', attachments: [{ kind: 'file', name: 'a.txt' }, { kind: 'file', name: 'b.txt' }, { kind: 'video', name: 'x.mp4' }] },
    'turn', async () => ({ result: { text: big } }), actions);
  expect(actions.map(action => action.kind)).toEqual(['file', 'file_skipped', 'video']);
  const parts = hostActionParts(actions);
  expect(parts.map(part => [part.toolName, part.note])).toEqual([['host_document_read', undefined], ['host_document_skip', '已达到本轮读取上限，需要时助手会再读取'], ['host_video_attach', '需要时由助手查看']]);
});

test('files and skills map to their own steps; unknown kinds and ids never leave the host', () => {
  const parts = hostActionParts([hostAction('file', '简报.pdf'), hostAction('skill', '动画广告创作'), { kind: 'secret', name: 'x' }]);
  expect(parts.map(part => [part.toolName, part.subject])).toEqual([['host_document_read', '《简报.pdf》'], ['host_skill_load', '《动画广告创作》']]);
  expect(hostActionParts(undefined)).toEqual([]);
});

test('each attachment is announced as running before its result is known', async () => {
  const seen = [];
  const actions = [];
  const opsRequest = async (_method, path) => {
    seen.push(`call:${path}`);
    return { result: { text: '正文' } };
  };
  await attachmentContent({ message: '看看', attachments: [{ kind: 'file', name: 'a.txt', resourceId: 'r1' }, { kind: 'file', name: 'b.txt', resourceId: 'r2' }] },
    't', opsRequest, actions, action => seen.push(`running:${action.name}:${action.state}`));
  expect(seen).toEqual(['running:a.txt:running', 'call:/ops/document.read', 'running:b.txt:running', 'call:/ops/document.read']);
  expect(hostActionParts([...actions, hostAction('image', 'c.png', 'running')]).map(part => part.state)).toEqual(['completed', 'completed', 'running']);
});
