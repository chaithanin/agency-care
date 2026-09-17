import { checkQuestions, grade, toClientQuestion } from './training.rules';

const q = (correctIndex: number) => ({ prompt: 'p', options: ['a', 'b', 'c', 'd'], correctIndex });

/** QA — module 7 grading, versioning guard, answer-key never leaks. No DB. */
describe('training rules — grading on the server', () => {
  const questions = [q(0), q(1), q(2), q(3), q(0)];
  it('all correct = 100 and passes at 80', () => {
    expect(grade([0, 1, 2, 3, 0], questions, 80)).toMatchObject({ correct: 5, score: 100, passed: true });
  });
  it('3/5 = 60, fails at 80 but passes at 60', () => {
    expect(grade([0, 1, 2, 9, 9], questions, 80)).toMatchObject({ correct: 3, score: 60, passed: false });
    expect(grade([0, 1, 2, 9, 9], questions, 60).passed).toBe(true);
  });
  it('missing answers count as wrong', () => {
    expect(grade([], questions, 50)).toMatchObject({ correct: 0, score: 0, passed: false });
  });
});

describe('training rules — a course needs exactly 5 well-formed questions', () => {
  it('accepts 5 valid', () => {
    expect(checkQuestions([q(0), q(1), q(2), q(3), q(0)]).ok).toBe(true);
  });
  it('rejects the wrong count', () => {
    expect(checkQuestions([q(0), q(1)]).ok).toBe(false);
  });
  it('rejects a bad option set or correct index', () => {
    expect(checkQuestions([{ prompt: 'p', options: ['a', 'b'], correctIndex: 0 }, q(0), q(0), q(0), q(0)]).ok).toBe(false);
    expect(checkQuestions([{ prompt: 'p', options: ['a', 'b', 'c', 'd'], correctIndex: 5 }, q(0), q(0), q(0), q(0)]).ok).toBe(false);
  });
});

describe('training rules — the answer key never leaves the server', () => {
  it('toClientQuestion drops correctIndex', () => {
    const client = toClientQuestion({ id: 'x', prompt: 'p', options: ['a', 'b', 'c', 'd'], sortOrder: 0 } as never);
    expect(client).not.toHaveProperty('correctIndex');
    expect(Object.keys(client).sort()).toEqual(['id', 'options', 'prompt', 'sortOrder']);
  });
});
