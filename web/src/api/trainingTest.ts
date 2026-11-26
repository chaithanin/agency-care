import { api } from './client';

export interface TCourse {
  id: string;
  title: string;
  sourceType: string;
  sourceRef: string | null;
  material: string;
  version: number;
  passingScore: number;
  isActive: boolean;
}

export interface TClientQuestion { id: string; prompt: string; options: string[]; sortOrder: number }
export interface TAttemptRow { id: string; courseId: string; courseTitle: string; version: number; score: number; passed: boolean; attemptNo: number; submittedAt: string; hasCertificate: boolean }
export interface TQuestionInput { prompt: string; options: string[]; correctIndex: number }

export const SOURCE_TYPES = [
  { key: 'sop', label: 'SOP' },
  { key: 'jd', label: 'Job Description' },
  { key: 'rules', label: 'Rules' },
  { key: 'other', label: 'Other' },
];

/** A person who still owes one or more active courses (A8). */
export interface TOutstandingRow {
  employeeId: string;
  name: string;
  code: string;
  position: string;
  done: number;
  total: number;
  missing: { id: string; title: string }[];
}
export interface TOutstanding {
  courses: number;
  people: number;
  rows: TOutstandingRow[];
  note?: string;
}

/** A person on a course and how they did (owner, 2026-11-26). */
export interface TAttendee {
  employeeId: string; name: string; code: string; assigned: boolean; dueDate: string | null;
  status: 'passed' | 'failed' | 'not_taken'; bestScore: number | null; attempts: number; lastAttemptAt: string | null;
}
export interface TAttendees { rows: TAttendee[]; summary: { total: number; passed: number; failed: number; notTaken: number } }

export const trainingTest = {
  attendees: (id: string) => api.get<TAttendees>(`/training-test/courses/${id}/attendees`).then((r) => r.data),
  /** Each person is notified (course_assigned); re-assigning only moves the due date. */
  assign: (id: string, employeeIds: string[], dueDate?: string) => api.post(`/training-test/courses/${id}/assign`, { employeeIds, dueDate: dueDate || undefined }).then((r) => r.data),
  courses: () => api.get<TCourse[]>('/training-test/courses').then((r) => r.data),
  learnerCourse: (id: string) => api.get<{ course: TCourse; questions: TClientQuestion[] }>(`/training-test/courses/${id}`).then((r) => r.data),
  create: (b: { title: string; sourceType: string; sourceRef?: string; material: string; passingScore?: number; questions: TQuestionInput[] }) => api.post<TCourse>('/training-test/courses', b).then((r) => r.data),
  submit: (id: string, answers: number[]) => api.post<{ attemptId: string; score: number; correct: number; total: number; passed: boolean; hasCertificate: boolean }>(`/training-test/courses/${id}/submit`, { answers }).then((r) => r.data),
  myHistory: () => api.get<TAttemptRow[]>('/training-test/my-history').then((r) => r.data),
  outstanding: () => api.get<TOutstanding>('/training-test/outstanding').then((r) => r.data),
  certificateUrl: (attemptId: string) => `/api/training-test/attempts/${attemptId}/certificate`,
};
