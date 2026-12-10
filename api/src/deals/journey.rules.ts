/**
 * Where the customer stands on the way to buying (owner, 2026-12-10, 54.jpg): "seen our project
 * (which one), talking online / waiting for an appointment, deciding / still thinking, plans to buy
 * but waiting". Pure: the facts are read by deal-journey.ts.
 *
 * Most of it is already written down, and is read rather than asked for again:
 *   talking online         an online customer, or an online meeting;
 *   waiting for a meeting  an appointment still to come;
 *   met at the office      a visit or an arrived appointment at the office;
 *   seen the project       a project visit (`meetingMode = project_visit`, or the older
 *                          `visitType = site_visit`), with the projects it names.
 * Two things no record shows - whether the customer is still deciding, or has decided and is waiting
 * to buy - are said by a person, on the deal (`bookings.journey_status`). Null means nobody has said.
 */
import { BadRequestException } from '@nestjs/common';

export const JOURNEY_MANUAL = ['deciding', 'waiting_to_buy'] as const;
export type JourneyManual = (typeof JOURNEY_MANUAL)[number];

export const JOURNEY_STEPS = ['talking_online', 'waiting_appointment', 'met_office', 'seen_project', 'deciding', 'waiting_to_buy'] as const;
export type JourneyStepKey = (typeof JOURNEY_STEPS)[number];

export const JOURNEY_LABEL: Record<JourneyStepKey, string> = {
  talking_online: 'Talking online',
  waiting_appointment: 'Waiting for an appointment',
  met_office: 'Met us at the office',
  seen_project: 'Seen the project',
  deciding: 'Deciding, still thinking',
  waiting_to_buy: 'Plans to buy, waiting',
};

/** The value to store, or why not. `null` and '' clear it. */
export function parseJourneyManual(value: unknown): JourneyManual | null {
  if (value === null || value === undefined || value === '') return null;
  if ((JOURNEY_MANUAL as readonly unknown[]).includes(value)) return value as JourneyManual;
  throw new BadRequestException(`Journey must be one of: ${JOURNEY_MANUAL.join(', ')}, or empty.`);
}

/** Appointment states after which the customer has come. Mirrors gallery-stats.rules.ts `displayStatus`. */
const ARRIVED = new Set(['checked_in', 'completed']);
/** Appointment states after which nobody is coming. */
const CALLED_OFF = new Set(['cancelled', 'no_show']);

export interface JourneyVisit {
  at: Date;
  meetingMode: string | null;
  visitType: string | null;
  /** Names of the projects the visit was about (looked up from its project ids). */
  projects: string[];
}
export interface JourneyAppointment {
  startTime: Date;
  status: string;
  meetingMode: string | null;
  projects: string[];
}
export interface JourneyFacts {
  /** The customer came in online (`leadType` or the deal's own source). */
  online: boolean;
  visits: JourneyVisit[];
  appointments: JourneyAppointment[];
  manual: string | null;
}

export interface JourneyStep {
  key: JourneyStepKey;
  label: string;
  /** Reached: the records show it, or a person said so. */
  reached: boolean;
  /** What showed it: "Lumina, Aqua · 3 December 2026". */
  detail: string | null;
  at: Date | null;
  /** Said by a person rather than read from the records. */
  manual: boolean;
}

export interface Journey {
  steps: JourneyStep[];
  /** The furthest step reached, which the card shows; null when nothing is known. */
  current: { key: JourneyStepKey; label: string; detail: string | null } | null;
  manual: JourneyManual | null;
}

const isProjectVisit = (v: { meetingMode: string | null; visitType?: string | null }) =>
  v.meetingMode === 'project_visit' || v.visitType === 'site_visit';
const isOffice = (v: { meetingMode: string | null; visitType?: string | null }) =>
  !isProjectVisit(v) && v.meetingMode !== 'online_meeting';

const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
const when = (d: Date) => `${day(d)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}`;
const names = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
const joinDetail = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ') || null;

/** The journey of one customer, from the facts and the step a person set. */
export function journeyOf(f: JourneyFacts, now: Date): Journey {
  const manual = (JOURNEY_MANUAL as readonly string[]).includes(f.manual ?? '') ? (f.manual as JourneyManual) : null;
  const newest = <T extends { at: Date }>(xs: T[]) => xs.slice().sort((a, b) => b.at.getTime() - a.at.getTime());

  const arrived = f.appointments.filter((a) => ARRIVED.has(a.status)).map((a) => ({ at: a.startTime, meetingMode: a.meetingMode, visitType: null, projects: a.projects }));
  const met = newest([...f.visits, ...arrived]);
  const seen = met.filter(isProjectVisit);
  const office = met.filter(isOffice);
  const onlineMeeting = met.filter((v) => v.meetingMode === 'online_meeting');
  const coming = f.appointments
    .filter((a) => !ARRIVED.has(a.status) && !CALLED_OFF.has(a.status) && a.startTime.getTime() > now.getTime())
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

  const step = (key: JourneyStepKey, reached: boolean, detail: string | null = null, at: Date | null = null, isManual = false): JourneyStep =>
    ({ key, label: JOURNEY_LABEL[key], reached, detail: reached ? detail : null, at: reached ? at : null, manual: isManual });

  const seenProjects = names(seen.flatMap((v) => v.projects));
  const steps: JourneyStep[] = [
    step('talking_online', f.online || onlineMeeting.length > 0, onlineMeeting.length ? `Online meeting · ${day(onlineMeeting[0].at)}` : null, onlineMeeting[0]?.at ?? null),
    step('waiting_appointment', coming.length > 0, coming.length ? joinDetail(when(coming[0].startTime), names(coming[0].projects).join(', ') || null) : null, coming[0]?.startTime ?? null),
    step('met_office', office.length > 0, office.length ? day(office[0].at) : null, office[0]?.at ?? null),
    step('seen_project', seen.length > 0, seen.length ? joinDetail(seenProjects.join(', ') || null, day(seen[0].at)) : null, seen[0]?.at ?? null),
    step('deciding', manual === 'deciding', null, null, true),
    step('waiting_to_buy', manual === 'waiting_to_buy', null, null, true),
  ];

  // The furthest along wins: what a person said, then a project seen, then a meeting.
  const order: JourneyStepKey[] = ['waiting_to_buy', 'deciding', 'seen_project', 'met_office', 'waiting_appointment', 'talking_online'];
  const top = order.map((k) => steps.find((s) => s.key === k)!).find((s) => s.reached) ?? null;
  return {
    steps,
    current: top ? { key: top.key, label: top.label, detail: top.key === 'seen_project' ? seenProjects.join(', ') || null : top.detail } : null,
    manual,
  };
}
