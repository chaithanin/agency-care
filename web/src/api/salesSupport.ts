import { api } from './client';

/** One inquiry an agency made in Booking that is waiting on the signed-in person (GET /sales-support/pending). */
export interface PendingInquiry {
  requestId: string;
  taskId: string;
  agencyName: string;
  project: string;
  unit: string;
  room: string;
  quota: string;
  topic: 'discount' | 'ready_to_buy' | 'other' | string;
  topicLabel: string;
  price: number | null;
  requestedDiscount: number;
  discountText: string;
  customerName: string;
  message: string;
  askedBy: string | null;
  createdAt: string;
  /** 0 in the first five minutes, then one more every five: the ring sounds again when it grows. */
  round: number;
  waitingMinutes: number;
  /** Agency Requests, on this request. */
  link: string;
  taskLink: string;
}

export interface PendingInquiries {
  enabled: boolean;
  now: string;
  remindEveryMinutes: number;
  /** Outside this person's ringing hours (09:00-18:00 on their working days): show, do not ring. */
  quiet?: boolean;
  items: PendingInquiry[];
}

export interface TakeResult {
  ok: boolean;
  requestId: string;
  taskId: string;
  taskLink: string;
  link: string;
  alreadyTaken: boolean;
  /** 'you', or the name of the colleague who took it first. */
  takenBy: string;
}

export const fetchPendingInquiries = () => api.get<PendingInquiries>('/sales-support/pending').then((r) => r.data);

export const takeInquiry = (requestId: string) =>
  api.post<TakeResult>(`/sales-support/${encodeURIComponent(requestId)}/take`).then((r) => r.data);
