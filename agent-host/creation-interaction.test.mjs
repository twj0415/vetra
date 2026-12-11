import test from 'node:test';
import assert from 'node:assert/strict';
import { creationQuestion, creationQuestionGroup, validateCreationAnswer, validateCreationAnswers } from './creation-question.mjs';
import { creationPlan } from './creation-plan.mjs';
import { durableLifecycleEvent } from './durable-event-view.mjs';
import { publicDurableTurn, turnAnswers } from './durable-session-owner.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';
// Bun on Windows may hold the SQLite file briefly after close; a leftover temp
// directory is not a test failure.
const cleanup = directory => { try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (error) { if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error; } };

test('public lifecycle exposes identity and actual tool outcome without result bodies', () => {
  assert.deepEqual(durableLifecycleEvent({ type: 'tool_execution_start', toolName: 'document_read', toolCallId: 'a', args: { secret: 'private' } }), { type: 'lifecycle', phase: 'tool', toolName: 'document_read', toolCallId: 'a' });
  assert.equal(durableLifecycleEvent({ type: 'tool_execution_end', entry: { model: [{ role: 'toolResult', isError: false }] } }).success, true);
  assert.equal(durableLifecycleEvent({ type: 'tool_execution_end', result: { isError: true } }).success, false);
  assert.equal(durableLifecycleEvent({ type: 'tool_execution_end' }).success, undefined);
  assert.equal(durableLifecycleEvent({ type: 'message_update' }), null);
});

test('attachment preparation failure persists without model work and survives reopen', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-attachment-failure-'));
  let calls = 0;
  let fixture = await modelFixture(directory, 'fixture', ['fixture'], () => { calls++; return { text: 'ok' }; });
  try {
    const entry = await fixture.store.ensureSession('creation:attachment-failure');
    const input = { turnId:'failed-turn', requestId:'failed-request', userText:'引用图片', attachments:[{assetId:'a',kind:'image'}] };
    const record = await fixture.store.failPreparation(entry, input, 'media_image_invalid');
    assert.equal(record.errorReason, 'media_image_invalid');
    assert.equal(record.status, 'failed');
    assert(Number.isFinite(Date.parse(record.completedAt)));
    assert.equal(calls, 0);
    const duplicate = await fixture.store.failPreparation(entry, input, 'media_image_invalid');
    assert.equal(duplicate.completedAt, record.completedAt);
    const sessionId = entry.sessionId;
    await fixture.close();
    fixture = await modelFixture(directory, 'fixture', ['fixture']);
    const history = await fixture.store.history('creation:attachment-failure', sessionId);
    assert.equal(history.active, null);
    assert.equal(history.turns.length, 1);
    assert.equal(history.turns[0].errorReason, 'media_image_invalid');
    assert.deepEqual(history.turns[0].attachments, input.attachments);
    assert.equal(history.turns[0].completedAt, record.completedAt);
  } finally { await fixture.close(); cleanup(directory); }
});
test('questions reject invalid choices and survive unrelated turns', () => {
  const question = creationQuestion('q1', { question: '作品类型？', options: [{ label: '图片', recommended: true }, { label: '视频', recommended: false }] });
  assert.deepEqual(question.options, [{ id: '1', label: '图片', description: '', recommended: true }, { id: '2', label: '视频', description: '' }]);
  const turns = [{ turnId: 't1', questions: [question] }];
  const answer = { turnId: 't1', questionId: 'q1', optionId: '1', text: '图片' };
  validateCreationAnswer(turns, answer, 'r1');
  assert.throws(() => validateCreationAnswer(turns, { ...answer, optionId: '3' }, 'r1'), { reason: 'invalid_creation_answer' });
  validateCreationAnswer([...turns, { turnId: 't2' }], answer, 'r1');
  assert.throws(() => validateCreationAnswer([{ ...turns[0], cancelled: true }], answer, 'r1'), { reason: 'creation_question_expired' });
  const answered = [...turns, { requestId: 'r1', questionAnswer: answer }];
  validateCreationAnswer(answered, answer, 'r1');
  assert.throws(() => validateCreationAnswer(answered, { ...answer, text: '视频' }, 'r1'), { reason: 'question_answer_conflict' });
  assert.throws(() => creationQuestion('q', { question: '类型', options: [{ label: '图片' }, { label: '图片' }] }));
  assert.throws(() => creationQuestion('q', { question: '类型', options: [{ label: '图片', recommended: 'true' }, { label: '视频' }] }), /invalid_creation_question/);
  assert.throws(() => creationQuestion('q', { question: '类型', options: [{ label: '图片', recommended: true }, { label: '视频', recommended: true }] }), /invalid_creation_question/);
});
test('grouped answers validate each question and reject mixed, duplicate or oversized groups', () => {
  const [a, b] = creationQuestionGroup('g', { questions: [{ question: '尺寸？' }, { question: '主体？' }] }).map(question => ({ ...question, turnId: 't1', status: 'waiting_user' }));
  const turns = [{ turnId: 't1', questions: [a, b] }];
  const answers = [{ turnId: 't1', questionId: a.id, text: '竖版' }, { turnId: 't1', questionId: b.id, text: '猫' }];
  validateCreationAnswers(turns, answers, 'r1', [a, b]);
  assert.throws(() => validateCreationAnswers(turns, [answers[0], answers[0]], 'r1', [a, b]), { reason: 'invalid_creation_answer' });
  assert.throws(() => validateCreationAnswers(turns, [answers[0], { ...answers[1], turnId: 't2' }], 'r1', [a, b]), { reason: 'invalid_creation_answer' });
  assert.throws(() => validateCreationAnswers(turns, [...answers, answers[0], answers[1]], 'r1', [a, b]), { reason: 'invalid_creation_answer' });
  assert.throws(() => validateCreationAnswers(turns, [answers[0], { ...answers[1], text: ' ' }], 'r1', [a, b]), { reason: 'invalid_creation_answer' });
  const replay = [...turns, { requestId: 'r1', questionAnswers: answers }];
  validateCreationAnswers(replay, answers, 'r1', [a, b]);
  assert.throws(() => validateCreationAnswers(replay, [answers[0]], 'r1', [a, b]), { reason: 'question_answer_conflict' });
  assert.deepEqual(turnAnswers({ questionAnswer: answers[0] }), [answers[0]]);
  assert.deepEqual(turnAnswers({ questionAnswers: answers, questionAnswer: answers[0] }), answers);
});
test('plan validates distinct steps and exposes persisted active projection without private effects', () => {
  const plan = creationPlan({ steps: [{ id: 'a', title: '读取素材', status: 'completed' }, { id: 'b', title: '编写草稿', status: 'in_progress' }] });
  assert.equal(plan.length, 2);
  assert.throws(() => creationPlan({ steps: plan.map(step => ({ ...step, status: 'in_progress' })) }));
  assert.throws(() => creationPlan({ steps: plan.map(step => ({ ...step, id: 'same' })) }));
  const projected = publicDurableTurn({ turnId: 't', effects: { plan, secret: 'private' }, content: 'private' }, true);
  assert.deepEqual(projected, { turnId: 't', status: 'running', plan });
});
test('official Durable executes creation tools and restores question, answer and plan history', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-creation-interaction-'));
  let calls = 0;
  let fixture = await modelFixture(directory, 'fixture', ['fixture'], () => {
    calls++;
    if (calls === 1) return { tool: 'creation_plan', id: 'plan-call', args: { steps: [{ id: 'a', title: '确认方向', status: 'in_progress' }, { id: 'b', title: '整理草稿', status: 'pending' }] } };
    if (calls === 2) return { tool: 'creation_question', id: 'question-call', args: { question: '创作哪种作品？', options: [{ label: '图片', recommended: true }, { label: '视频' }] } };
    return { text: '请确认方向。' };
  });
  try {
    const entry = await fixture.store.ensureSession('creation:interaction');
    const events = [];
    const submission = await fixture.store.submit(entry, { turnId: 'turn-1', requestId: 'request-1', userText: '创作', content: '创作' });
    const record = await fixture.store.wait(entry, submission, { onEvent: event => events.push(event) });
    assert.equal(record.error, null, JSON.stringify(record));
    assert(Number.isFinite(Date.parse(record.completedAt)));
    assert(Date.parse(record.completedAt) >= Date.parse(record.createdAt));
    assert.equal(record.questions.length, 1); assert.equal(record.plan.length, 2);
    assert.equal(publicDurableTurn(record).questions[0].options[0].recommended, true);
    assert(events.some(event => event.type === 'tool_execution_end' && event.toolName === 'creation_plan' && durableLifecycleEvent(event).success));
    const answer = { turnId: 'turn-1', questionId: record.questions[0].id, optionId: '1', text: '图片' };
    const next = await fixture.store.submit(entry, { turnId: 'turn-2', requestId: 'request-2', userText: '图片', content: '图片', questionAnswer: answer });
    await fixture.store.wait(entry, next);
    const sessionId = entry.sessionId;
    await fixture.close(); fixture = await modelFixture(directory, 'fixture', ['fixture']);
    const history = await fixture.store.history('creation:interaction', sessionId);
    assert.deepEqual(history.turns[0].plan, record.plan);
    assert.deepEqual(history.turns[0].questions[0].options, record.questions[0].options);
    assert.equal(history.turns[0].completedAt, record.completedAt);
    assert.deepEqual(history.turns[1].questionAnswer, answer);
    assert.deepEqual(history.turns[1].questions, []);
    assert.deepEqual(history.turns[1].plan, []);
  } finally { await fixture.close(); cleanup(directory); }
});
