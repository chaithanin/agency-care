/**
 * Training & Test rules (Baseline v1.0 · module 7) — pure functions.
 *
 * Grading happens here on the server. The correct-answer index lives only in
 * these inputs and never leaves the backend. A result is anchored to the course
 * version it was taken against, so editing an SOP later cannot change what a past
 * learner was actually tested on.
 */

export const SOURCE_TYPES = ['sop', 'jd', 'rules', 'other'] as const;
export const QUESTIONS_PER_COURSE = 5;
export const OPTIONS_PER_QUESTION = 4;

export interface GradedQuestion {
  correctIndex: number;
}

export interface GradeResult {
  total: number;
  correct: number;
  score: number; // percent, rounded
  passed: boolean;
}

/** Grade an attempt against the version's questions. answers[i] is the chosen option. */
export function grade(answers: number[], questions: GradedQuestion[], passingScore: number): GradeResult {
  const total = questions.length;
  let correct = 0;
  for (let i = 0; i < total; i++) {
    if (answers[i] === questions[i].correctIndex) correct++;
  }
  const score = total > 0 ? Math.round((correct / total) * 100) : 0;
  return { total, correct, score, passed: score >= passingScore };
}

export interface QuestionInput {
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface CourseCheck { ok: boolean; error?: string }

/** A course must have exactly 5 well-formed questions before it can be published. */
export function checkQuestions(questions: QuestionInput[]): CourseCheck {
  if (questions.length !== QUESTIONS_PER_COURSE) {
    return { ok: false, error: `A course needs exactly ${QUESTIONS_PER_COURSE} questions` };
  }
  for (const [i, q] of questions.entries()) {
    if (!q.prompt?.trim()) return { ok: false, error: `Question ${i + 1} has no prompt` };
    if (!Array.isArray(q.options) || q.options.length !== OPTIONS_PER_QUESTION || q.options.some((o) => !o?.trim())) {
      return { ok: false, error: `Question ${i + 1} needs ${OPTIONS_PER_QUESTION} non-empty options` };
    }
    if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex >= OPTIONS_PER_QUESTION) {
      return { ok: false, error: `Question ${i + 1} has an invalid correct answer` };
    }
  }
  return { ok: true };
}

export function isPassingScore(v: unknown): boolean {
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100;
}

/** Strip the answer key — the shape sent to the browser for taking the test. */
export function toClientQuestion(q: { id: string; prompt: string; options: unknown; sortOrder: number }) {
  return { id: q.id, prompt: q.prompt, options: q.options as string[], sortOrder: q.sortOrder };
}
