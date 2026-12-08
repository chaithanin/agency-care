/** The kinds of meeting the owner named. On their own so the search can read them without the service. */
export const MEETING_TYPES = [
  { key: 'morning', label: 'Morning meeting' },
  { key: 'weekly', label: 'Weekly meeting' },
  { key: 'other', label: 'Other meeting' },
] as const;
export type MeetingType = (typeof MEETING_TYPES)[number]['key'];
export const isMeetingType = (v: unknown): v is MeetingType =>
  typeof v === 'string' && MEETING_TYPES.some((t) => t.key === v);
