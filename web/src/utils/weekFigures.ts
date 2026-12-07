/**
 * The five figures of "Your Performance This Week" on Home: what the card calls each one and what it
 * counts. The keys are the server's (api/src/home/performance-week.service.ts) and the `?week=` value.
 */
export const WEEK_FIGURES = {
  conversation: { label: 'General Note', what: 'notes', counted: 'Notes written' },
  activity: { label: 'Activity', what: 'visit, call or text reports', counted: 'Visit, call and text reports sent' },
  newCustomer: { label: 'New Customer', what: 'new customers', counted: 'Customers added' },
  deal: { label: 'Deal', what: 'new deals', counted: 'Deals created' },
  task: { label: 'Task', what: 'task updates', counted: 'Tasks added or updated' },
} as const;

export type WeekFigure = keyof typeof WEEK_FIGURES;

/** The figure an address asks for, or null: anything else in `?week=` opens nothing. */
export function weekFigureOf(value: string | null | undefined): WeekFigure | null {
  return value && Object.prototype.hasOwnProperty.call(WEEK_FIGURES, value) ? (value as WeekFigure) : null;
}
