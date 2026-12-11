const questionProperties = {
  question: { type: 'string', minLength: 1, maxLength: 600 },
  reason: { type: 'string', maxLength: 600 },
  dependsOn: { type: 'string', maxLength: 120 },
  options: { type: 'array', maxItems: 5, items: { type: 'object', additionalProperties: false, properties: {
    label: { type: 'string', minLength: 1, maxLength: 100 },
    description: { type: 'string', maxLength: 300 },
    recommended: { type: 'boolean' },
  }, required: ['label'] } },
};
export const CREATION_QUESTION_PARAMETERS = { type: 'object', additionalProperties: false, properties: { ...questionProperties,
  questions: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', additionalProperties: false, properties: questionProperties, required: ['question'] } },
} };

export function creationQuestion(id, args) {
  if (typeof args?.question !== 'string' || !args.question.trim() || args.question.length > 600 || (args.options !== undefined && (!Array.isArray(args.options) || args.options.length === 1 || args.options.length > 5))) throw new Error('invalid_creation_question');
  for (const [key, limit] of [['reason', 600], ['dependsOn', 120]]) {
    if (args[key] !== undefined && (typeof args[key] !== 'string' || args[key].length > limit)) throw new Error('invalid_creation_question');
  }
  const options = (args.options || []).map((option, index) => {
    if (typeof option?.label !== 'string' || !option.label.trim() || option.label.length > 100 || (option.description !== undefined && (typeof option.description !== 'string' || option.description.length > 300))) throw new Error('invalid_creation_question');
    if (option.recommended !== undefined && typeof option.recommended !== 'boolean') throw new Error('invalid_creation_question');
    return {
      id: String(index + 1),
      label: option.label.trim(),
      description: option.description || '',
      ...(option.recommended ? { recommended: true } : {}),
    };
  });
  if (new Set(options.map(option => option.label)).size !== options.length) throw new Error('invalid_creation_question');
  if (options.filter(option => option.recommended).length > 1) throw new Error('invalid_creation_question');
  return { id, question: args.question.trim(), options, ...(args.reason ? { reason: args.reason } : {}), ...(args.dependsOn ? { dependsOn: args.dependsOn } : {}) };
}
export function creationQuestionGroup(id, args) {
  if (args.questions && (args.question || args.options)) throw new Error('invalid_creation_question_group');
  const values = args.questions || [args];
  if (!Array.isArray(values) || !values.length || values.length > 3 || (values.length > 1 && values.some(item => item.dependsOn))) throw new Error('invalid_creation_question_group');
  return values.map((item, index) => ({ ...creationQuestion(values.length === 1 ? id : id + ':' + (index + 1), item), groupId: id }));
}

const answerFailure = reason => Object.assign(new Error(reason), { reason });

/** One submission may carry every answer of one question group; each answer is checked as if sent alone. */
export function validateCreationAnswers(turns, answers, requestId, questions = []) {
  if (!answers?.length) return;
  if (answers.length > 3) throw answerFailure('invalid_creation_answer');
  const replay = turns.find(turn => turn.requestId === requestId);
  if (replay) { if (JSON.stringify(replay.questionAnswers || [replay.questionAnswer].filter(Boolean)) !== JSON.stringify(answers)) throw answerFailure('question_answer_conflict'); return; }
  const turnIds = new Set(answers.map(answer => answer?.turnId)), ids = new Set(answers.map(answer => answer?.questionId));
  if (turnIds.size !== 1 || ids.size !== answers.length) throw answerFailure('invalid_creation_answer');
  const groups = new Set(answers.map(answer => questions.find(item => item.id === answer.questionId && item.turnId === answer.turnId)?.groupId));
  if (groups.size > 1) throw answerFailure('invalid_creation_answer');
  for (const answer of answers) validateCreationAnswer(turns, answer, requestId, questions);
}

export function validateCreationAnswer(turns, answer, requestId, questions = []) {
  if (!answer) return;
  const replay = turns.find(turn => turn.requestId === requestId);
  if (replay) { if (JSON.stringify(replay.questionAnswer) !== JSON.stringify(answer)) throw Object.assign(new Error('question_answer_conflict'), { reason: 'question_answer_conflict' }); return; }
  const latest = turns.find(turn => turn.turnId === answer.turnId);
  const question = questions.find(item => item.id === answer.questionId && item.turnId === answer.turnId) || latest?.questions?.find(item => item.id === answer.questionId);
  const answered = turns.some(turn => turn.questionAnswer?.questionId === answer.questionId && turn.questionAnswer.turnId === answer.turnId && turn.requestId !== requestId);
  if (!question || !latest || latest.cancelled || latest.error || answered || (question.status && question.status !== 'waiting_user' && question.answerRequestId !== requestId) || (answer.revision !== undefined && question.revision !== answer.revision) || (answer.workItemId && question.workItemId !== answer.workItemId)) throw Object.assign(new Error('creation_question_expired'), { reason: 'creation_question_expired' });
  if (typeof answer.text !== 'string' || !answer.text.trim() || answer.text.length > 4000 || (answer.optionId && !question.options.some(option => option.id === answer.optionId))) throw Object.assign(new Error('invalid_creation_answer'), { reason: 'invalid_creation_answer' });
}
