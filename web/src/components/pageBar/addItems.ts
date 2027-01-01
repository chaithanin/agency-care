/**
 * What + Add in the page bar offers (owner, 2026-12-29: "Add an option to add any activity or task or
 * request from the bar easily please"). A task and an activity are added where you are, in their own
 * dialogs. A request opens its page's own form (`?new=1`), and is offered only to a person whose
 * menu has that page: + Add never leads anyone to a page they cannot open.
 */
export interface AddRequest {
  key: string;
  label: string;
  hint: string;
  /** The page, as the menu names it. */
  path: string;
  /** The page with its form open. */
  to: string;
}

export const ADD_REQUESTS: readonly AddRequest[] = [
  { key: 'help', label: 'Help request', hint: 'Ask a colleague or a department for help', path: '/help-requests', to: '/help-requests?new=1' },
  { key: 'leave', label: 'Leave', hint: 'Ask for days off', path: '/leave', to: '/leave?new=1' },
  { key: 'expense', label: 'Expense claim', hint: 'Claim back money spent for work', path: '/expenses', to: '/expenses?new=1' },
];

/** The requests this person may make: the ones whose page is in their menu. */
export const addRequests = (menuPaths: ReadonlySet<string>): AddRequest[] => ADD_REQUESTS.filter((r) => menuPaths.has(r.path));

/** The pages of a menu, without their `?tab=` and the like. */
export const pathsOf = (items: readonly { to: string }[]): Set<string> => new Set(items.map((i) => i.to.split('?')[0]));
