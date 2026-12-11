export const CREATION_PLAN_PARAMETERS = { type: 'object', additionalProperties: false, properties: {
  steps: { type: 'array', minItems: 2, maxItems: 8, items: { type: 'object', additionalProperties: false, properties: {
    id: { type: 'string', minLength: 1, maxLength: 80 },
    title: { type: 'string', minLength: 1, maxLength: 100 },
    status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
  }, required: ['id', 'title', 'status'] } },
}, required: ['steps'] };

export function creationPlan(args) {
  if (!Array.isArray(args?.steps) || args.steps.length < 2 || args.steps.length > 8) throw new Error('invalid_creation_plan');
  const steps = args.steps.map(step => {
    if (typeof step?.id !== 'string' || !step.id.trim() || step.id.length > 80 || typeof step.title !== 'string' || !step.title.trim() || step.title.length > 100 || !['pending', 'in_progress', 'completed'].includes(step.status)) throw new Error('invalid_creation_plan');
    return { id: step.id.trim(), title: step.title.trim(), status: step.status };
  });
  if (new Set(steps.map(step => step.id)).size !== steps.length || steps.filter(step => step.status === 'in_progress').length > 1) throw new Error('invalid_creation_plan');
  return steps;
}
