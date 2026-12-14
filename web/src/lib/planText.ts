import type { PlanContent } from '../../../shared/protocol';

/** An editable copy. Only carry the proposed work and its state into the new chat. */
export function planText(plan: PlanContent): string {
  const steps = plan.steps.map(({ label, status }) => {
    const box = status === 'completed' ? '[x]' : '[ ]';
    return `- ${box} ${label}${status === 'in_progress' ? ' (in progress)' : ''}`;
  });
  return [plan.markdown?.trim(), steps.length ? '## Checklist\n\n' + steps.join('\n') : ''].filter(Boolean).join('\n\n');
}
