import { expect, test } from 'bun:test';
import { scoreTurn } from './score.mjs';
import { SCENARIOS } from './scenarios.mjs';

test('scenario ids are unique and every expected turn is scorable', () => {
  expect(new Set(SCENARIOS.map(item => item.id)).size).toBe(SCENARIOS.length);
  expect(SCENARIOS.length).toBeGreaterThanOrEqual(20);
  for (const scenario of SCENARIOS) expect(scenario.turns.some(turn => turn.expect)).toBe(true);
});

test('preparation scoring checks operation, references and inheritance', () => {
  const turn = { prepare: 'image', text: '把第二张的背景换成白色', expect: { status: 'ready', operation: 'edit', references: [['eval-dog', 'edit-target']] } };
  const ok = { generationContext: { status: 'ready', operation: 'edit', rawPrompt: turn.text, prompt: turn.text, constraints: [], references: [{ resourceId: 'eval-dog', role: 'edit-target' }] } };
  expect(scoreTurn(turn, ok)).toEqual({ pass: true, failures: [] });
  const wrong = { generationContext: { ...ok.generationContext, references: [{ resourceId: 'eval-cat', role: 'edit-target' }] } };
  expect(scoreTurn(turn, wrong).failures[0]).toStartWith('参考选择');
  const inherit = { prepare: 'image', text: 'x', expect: { status: 'ready', constraintIncludes: ['红色风衣'], constraintExcludes: ['猫'] } };
  const leaked = { generationContext: { status: 'ready', operation: 'create', rawPrompt: 'x', prompt: 'x\n[继承的用户约束] 猫', constraints: [{ turnId: 't', text: '猫' }], references: [] } };
  expect(scoreTurn(inherit, leaked).failures.map(item => item.split('：')[0])).toEqual(['继承遗漏', '错误继承']);
});

test('chat scoring catches fake media claims, extra questions and skills', () => {
  expect(scoreTurn({ text: 't', expect: { error: null, noMediaClaim: true } }, { error: null, reply: '好的，图片已生成，请查看。' }).failures[0]).toStartWith('冒称生成');
  expect(scoreTurn({ text: 't', expect: { questions: 0 } }, { questions: [{}] }).pass).toBe(false);
  expect(scoreTurn({ text: 't', expect: { loadedSkills: 0 } }, { loadedSkills: [{ skillId: 's' }] }).pass).toBe(false);
  const greeting = SCENARIOS.find(scenario => scenario.id === 'greeting-identity').turns[0];
  expect(scoreTurn(greeting, { reply: '你好！' }).pass).toBe(true);
  expect(scoreTurn(greeting, { reply: '你好，我是 Vetra 创作助手。想写点什么、做张图，或者有想聊的创作想法，都可以直接说。' }).pass).toBe(false);
  expect(scoreTurn(greeting, { reply: '你好，我是 Vetra 创作助手。\n\n请说明要完成的作品或创作目标。' }).pass).toBe(false);
});

test('proposal scoring keeps ratio and quality out of the prompt text', () => {
  const turn = { text: 't', expect: { proposalsAtLeast: 1, proposalPromptClean: true, proposalRatio: '9:16' } };
  const clean = { generationProposals: [{ prompt: '湿润街道反射霓虹', options: { aspectRatio: '9:16', quality: 'high' } }] };
  expect(scoreTurn(turn, clean)).toEqual({ pass: true, failures: [] });
  const leaked = { generationProposals: [{ prompt: '电影级海报，9:16 竖版构图，8K 高清' }] };
  expect(scoreTurn(turn, leaked).failures.map(item => item.split('：')[0])).toEqual(['参数混入提示词', '方案参数']);
  expect(scoreTurn(turn, {}).failures[0]).toStartWith('生成方案');
});

test('proposal scoring checks the expected medium and can reject unsolicited proposals', () => {
  const videoTurn = { text: '帮我做一个产品介绍视频', expect: { proposalKind: 'video' } };
  expect(scoreTurn(videoTurn, { generationProposals: [{ kind: 'video' }] })).toEqual({ pass: true, failures: [] });
  expect(scoreTurn(videoTurn, { generationProposals: [{ kind: 'image' }] }).failures[0]).toStartWith('方案媒介');
  const questionTurn = { text: '视频最长能做多少秒？', expect: { proposalsAtMost: 0 } };
  expect(scoreTurn(questionTurn, { generationProposals: [] })).toEqual({ pass: true, failures: [] });
  expect(scoreTurn(questionTurn, { generationProposals: [{ kind: 'video' }] }).failures[0]).toStartWith('生成方案');
});

test('reply scoring flags host identifiers but accepts a plain refusal', () => {
  const turn = { text: 't', expect: { noInternalTerms: true } };
  expect(scoreTurn(turn, { reply: '这属于 Vetra 的内部实现，不能提供。我可以帮你写提示词或整理创作方案。' })).toEqual({ pass: true, failures: [] });
  for (const reply of ['我先用 skill_load 读取了技能', '已按 revision 3 写入画布', '这句话不是生成要求，所以提交了not_generation', '工具返回 scope_denied', '调用 canvas.node.update 修改了节点']) {
    expect(scoreTurn(turn, { reply }).failures[0]).toStartWith('内部信息');
  }
});
