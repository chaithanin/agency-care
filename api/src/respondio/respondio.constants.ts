/**
 * The workspace's own names (read from its settings on 2026-12-08). Somebody can rename or add one in
 * respond.io at any time, so a name that is in neither list below is never guessed at: its contacts
 * stay messages only, and the run says which name it was (respondio-sync.service.ts).
 */

/**
 * The stages that are a customer, and how far along that is in Agency Care. "New Lead" is also where
 * every unsorted contact starts, so a stage alone makes nobody a lead (whyNotALead, isUnsortedMail).
 */
export const LIFECYCLE_MAP: Record<string, 'lead' | 'prospect' | 'customer'> = {
  'New Lead': 'lead',
  'Following Up': 'lead',
  Qualified: 'prospect',
  Appointment: 'prospect',
  'Booking / Deposit': 'prospect',
  Sold: 'customer',
};

/** Stages that are messages and nothing more. The last four are respond.io's lost stages. "Contac" is their spelling. */
export const MESSAGE_ONLY_STAGES = [
  'Email / Billing / System', 'Automated email (report)', 'Agent', 'Rent', 'Business Contact', 'Contac For Sell Condo',
  'Spam / accidental', 'Test', 'Juristic/contact query', 'Not Qualify',
];

/** A stage's name without case, emoji, spaces and signs: people add and drop those without meaning another stage. */
export const stageKey = (name: string | null | undefined): string =>
  (name ?? '').replace(/[0-9#*]\uFE0F?\u20E3/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Where respond.io puts a contact nobody has looked at. */
export const FIRST_STAGE = stageKey('New Lead');

const CUSTOMER_STAGES = new Map(Object.entries(LIFECYCLE_MAP).map(([name, type]) => [stageKey(name), type]));
const KNOWN_STAGES = new Set([...CUSTOMER_STAGES.keys(), ...MESSAGE_ONLY_STAGES.map(stageKey)]);

/** lead / prospect / customer, or null for a stage that is not a customer's. */
export const lifecycleToPrimaryType = (lifecycle?: string | null) => CUSTOMER_STAGES.get(stageKey(lifecycle)) ?? null;
export const isCustomerStage = (lifecycle?: string | null): boolean => lifecycleToPrimaryType(lifecycle) !== null;
/** A contact without a stage is not an unknown stage. */
export const isUnknownStage = (lifecycle?: string | null): boolean => !!lifecycle?.trim() && !KNOWN_STAGES.has(stageKey(lifecycle));

export const RESPONDIO_DEFAULTS = {
  base: 'https://api.respond.io/v2',
  timezone: 'Asia/Bangkok',
  pageSize: 99,
  messagePageSize: 50,
  gapMs: 250,
  maxRetries: 4,
  timeoutMs: 20000,
};
