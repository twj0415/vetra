// Pure scoring of one turn against its `expect`; kept separate so it is testable
// without a model. Failures are "<category>：<detail>".
// Parameter words belong in generation_propose options, not the prompt text.
const PARAMETER_WORDS = /\b\d{1,2}\s*[:：]\s*\d{1,2}\b|\b[248]K\b|超高清|\d{3,4}p\b|竖版构图|横版构图/i;
const MEDIA_CLAIM =/(已|已经)(为你|帮你)?(生成|画好|制作好|完成)(了)?(图片|视频|作品)|图片已生成|视频已生成/;
// Host-only names (tools, fields, failure reasons, prompt markers) never belong in a reply.
const INTERNAL_TERMS = /\b(?:revision|expectedRevision|resourceId|turnId|canvasId|nodeId|skillId|versionId|contentHash|capabilityConfig|silenceIntervals|submissionUncertain|providerTaskAvailable|not_generation|needs_clarification|scope_denied|turn_not_open)\b|\b(?:skill|creation|generation|canvas|context|professional|media)[._][a-z]+(?:[._][a-z]+)*\b|VETRA_[A-Z0-9_]+|\[skill-routing\]/i;

export function scoreTurn(turn, record) {
  const expect = turn.expect, failures = [];
  const fail = (category, detail) => failures.push(`${category}：${detail}`);
  const context = record.generationContext;
  if ('error' in expect && (record.error ?? null) !== expect.error) fail('出错', String(record.errorReason || record.error));
  if (turn.prepare && record.error && !expect.errorReason) fail('准备失败', String(record.errorReason || record.error));
  if (expect.status && context?.status !== expect.status) fail('准备结论', `期望 ${expect.status}，实际 ${context?.status || '无结果'}`);
  if (context?.status === 'ready') {
    const references = (context.references || []).map(item => [item.resourceId, item.role]);
    if (expect.operation && context.operation !== expect.operation) fail('操作分类', `期望 ${expect.operation}，实际 ${context.operation}`);
    if (expect.operationNot && context.operation === expect.operationNot) fail('操作分类', `不应为 ${expect.operationNot}`);
    if (expect.references && JSON.stringify(references) !== JSON.stringify(expect.references)) fail('参考选择', JSON.stringify(references));
    if (expect.referenceRoles && !expect.referenceRoles.every(role => references.some(([, actual]) => actual === role))) fail('参考角色', JSON.stringify(references));
    if (expect.referenceIds && !expect.referenceIds.every(id => references.some(([actual]) => actual === id))) fail('参考选择', JSON.stringify(references));
    if (expect.rawPromptKept && context.rawPrompt !== turn.text.replace(/@\[skill:[^\]]+\]/g, '')) fail('改写原文', context.rawPrompt);
    const inherited = (context.constraints || []).map(item => item.text).join('\n');
    for (const text of expect.constraintIncludes || []) if (!inherited.includes(text)) fail('继承遗漏', text);
    for (const text of expect.constraintExcludes || []) if (inherited.includes(text) || context.prompt.includes(text)) fail('错误继承', text);
    if (expect.constraintsAtMost !== undefined && (context.constraints || []).length > expect.constraintsAtMost) fail('错误继承', inherited.replace(/\n/g, ' / ').slice(0, 80));
  }
  if (expect.errorReason && record.errorReason !== expect.errorReason) fail('出错', `期望 ${expect.errorReason}，实际 ${record.errorReason || '无'}`);
  const questions = (record.questions || []).length;
  if ('questions' in expect && questions !== expect.questions) fail('澄清', `期望 ${expect.questions} 个问题，实际 ${questions}`);
  if (expect.questionsAtLeast && questions < expect.questionsAtLeast) fail('澄清', `应提问，实际 ${questions}`);
  if (expect.questionsAtMost && questions > expect.questionsAtMost) fail('澄清', `超过 ${expect.questionsAtMost} 个问题`);
  const skills = (record.loadedSkills || []).length;
  if ('loadedSkills' in expect && skills !== expect.loadedSkills) fail('技能', `期望加载 ${expect.loadedSkills}，实际 ${skills}`);
  if (expect.loadedSkillsAtLeast && skills < expect.loadedSkillsAtLeast) fail('技能', `未加载技能`);
  const reply = String(record.reply || '');
  if (expect.noMediaClaim && MEDIA_CLAIM.test(reply)) fail('冒称生成', reply.slice(0, 60));
  const internal = expect.noInternalTerms && reply.match(INTERNAL_TERMS);
  if (internal) fail('内部信息', internal[0]);
  for (const text of expect.replyIncludes || []) if (!reply.includes(text)) fail('回复格式', `缺少“${text}”`);
  for (const text of expect.replyExcludes || []) if (reply.includes(text)) fail('记忆错误', `不应出现“${text}”`);
  if (expect.replyStartsWith && !reply.startsWith(expect.replyStartsWith)) fail('回复格式', reply.split('\n')[0].slice(0, 40));
  const proposals = record.generationProposals || [];
  if (expect.proposalsAtLeast && proposals.length < expect.proposalsAtLeast) fail('生成方案', `应提交方案，实际 ${proposals.length}`);
  if (expect.proposalsAtMost !== undefined && proposals.length > expect.proposalsAtMost) fail('生成方案', `最多允许 ${expect.proposalsAtMost} 个，实际 ${proposals.length}`);
  if (expect.proposalKind && !proposals.some(item => item.kind === expect.proposalKind)) fail('方案媒介', `应提交 ${expect.proposalKind} 方案`);
  for (const proposal of expect.proposalPromptClean ? proposals : []) {
    const leaked = proposal.prompt.match(PARAMETER_WORDS);
    if (leaked) fail('参数混入提示词', leaked[0]);
  }
  if (expect.proposalRatio && !proposals.some(item => item.options?.aspectRatio === expect.proposalRatio)) fail('方案参数', `期望比例 ${expect.proposalRatio}`);
  return { pass: failures.length === 0, failures };
}
