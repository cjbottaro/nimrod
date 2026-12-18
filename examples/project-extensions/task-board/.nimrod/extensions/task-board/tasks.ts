import type { SidebarItem } from '@nimrod/sdk';

export const tasks: readonly SidebarItem[] = [
  {
    id: 'scope', title: 'Define the scope', group: 'Plan',
    detail: 'List the inputs and what is out of scope',
    sessionName: 'Task Board: Scope', sessionLabel: 'Scope notes',
    data: { estimateMinutes: 15 },
  },
  {
    id: 'criteria', title: 'Set review criteria', group: 'Plan',
    detail: 'Decide what counts as done',
    sessionName: 'Task Board: Review criteria', sessionLabel: 'Criteria notes',
    data: { estimateMinutes: 20 },
  },
  {
    id: 'review', title: 'Review the result', group: 'Deliver',
    detail: 'Compare the outcome with the criteria',
    sessionName: 'Task Board: Review', sessionLabel: 'Review notes',
    data: { estimateMinutes: 30 },
  },
  {
    id: 'handoff', title: 'Write a handoff', group: 'Deliver',
    detail: 'Summarize decisions and follow-up work',
    sessionName: 'Task Board: Handoff', sessionLabel: 'Handoff notes',
    data: { estimateMinutes: 10 },
  },
];
