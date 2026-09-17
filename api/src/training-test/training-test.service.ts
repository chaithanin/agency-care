import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { buildCertificatePdf } from './certificate';
import {
  QuestionInput, SOURCE_TYPES, checkQuestions, grade, isPassingScore, toClientQuestion,
} from './training.rules';

interface Actor { userId: string; role?: string; employeeId?: string }
const isManager = (a: Actor) => ['super_admin', 'admin', 'manager'].includes(a.role ?? '');

@Injectable()
export class TrainingTestService {
  constructor(private prisma: PrismaService, private storage: StorageService) {}

  actorOf(user: { id: string; role?: string; employeeId?: string }): Actor {
    return { userId: user.id, role: user.role, employeeId: user.employeeId };
  }

  // ── courses ──────────────────────────────────────────────────
  async listCourses() {
    return this.prisma.trainingCourse.findMany({ where: { isActive: true }, orderBy: { title: 'asc' } });
  }

  /** Course for taking the test — questions carry NO answer key. */
  async courseForLearner(courseId: string) {
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId } });
    if (!course) throw new NotFoundException('Course not found');
    const questions = await this.prisma.trainingQuestion.findMany({
      where: { courseId, version: course.version }, orderBy: { sortOrder: 'asc' },
      select: { id: true, prompt: true, options: true, sortOrder: true },
    });
    return { course: { id: course.id, title: course.title, material: course.material, version: course.version, passingScore: course.passingScore, sourceType: course.sourceType, sourceRef: course.sourceRef }, questions: questions.map(toClientQuestion) };
  }

  /** Full course incl. answer key — managers only, for editing. */
  async courseForEditor(actor: Actor, courseId: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can edit courses');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId } });
    if (!course) throw new NotFoundException('Course not found');
    const questions = await this.prisma.trainingQuestion.findMany({ where: { courseId, version: course.version }, orderBy: { sortOrder: 'asc' } });
    return { course, questions };
  }

  async createCourse(actor: Actor, dto: { title: string; sourceType: string; sourceRef?: string; material: string; passingScore?: number; questions: QuestionInput[] }) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can create courses');
    if (!dto.title?.trim()) throw new BadRequestException('Title is required');
    if (!SOURCE_TYPES.includes(dto.sourceType as never)) throw new BadRequestException('Unknown source type');
    if (!dto.material?.trim()) throw new BadRequestException('Learning material is required');
    if (dto.passingScore !== undefined && !isPassingScore(dto.passingScore)) throw new BadRequestException('Passing score must be 1–100');
    const check = checkQuestions(dto.questions ?? []);
    if (!check.ok) throw new BadRequestException(check.error);

    return this.prisma.trainingCourse.create({
      data: {
        title: dto.title.trim(), sourceType: dto.sourceType, sourceRef: dto.sourceRef?.trim() || null,
        material: dto.material.trim(), passingScore: dto.passingScore ?? 80, version: 1, createdById: actor.userId,
        questions: { create: dto.questions.map((q, i) => ({ version: 1, prompt: q.prompt.trim(), options: q.options as never, correctIndex: q.correctIndex, sortOrder: i })) },
      },
    });
  }

  /**
   * Edit a course. If the material or questions change, the version is bumped and
   * a fresh set of questions is written for the new version — the old questions
   * stay, so past attempts still reference the exact content they were tested on.
   */
  async updateCourse(actor: Actor, courseId: string, dto: { title?: string; sourceRef?: string; material?: string; passingScore?: number; questions?: QuestionInput[] }) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can edit courses');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId } });
    if (!course) throw new NotFoundException('Course not found');
    if (dto.passingScore !== undefined && !isPassingScore(dto.passingScore)) throw new BadRequestException('Passing score must be 1–100');

    const contentChanged = dto.material !== undefined && dto.material.trim() !== course.material;
    const questionsChanged = Array.isArray(dto.questions);
    if (questionsChanged) {
      const check = checkQuestions(dto.questions!);
      if (!check.ok) throw new BadRequestException(check.error);
    }
    const bump = contentChanged || questionsChanged;
    const newVersion = bump ? course.version + 1 : course.version;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.trainingCourse.update({
        where: { id: courseId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.sourceRef !== undefined ? { sourceRef: dto.sourceRef.trim() || null } : {}),
          ...(dto.material !== undefined ? { material: dto.material.trim() } : {}),
          ...(dto.passingScore !== undefined ? { passingScore: dto.passingScore } : {}),
          ...(bump ? { version: newVersion } : {}),
        },
      });
      if (questionsChanged) {
        // new version → new question rows; the old version's questions are left in place
        await tx.trainingQuestion.createMany({
          data: dto.questions!.map((q, i) => ({ courseId, version: newVersion, prompt: q.prompt.trim(), options: q.options as never, correctIndex: q.correctIndex, sortOrder: i })),
        });
      } else if (bump) {
        // material changed but questions unchanged — carry the current questions to the new version
        const cur = await tx.trainingQuestion.findMany({ where: { courseId, version: course.version } });
        await tx.trainingQuestion.createMany({
          data: cur.map((q) => ({ courseId, version: newVersion, prompt: q.prompt, options: q.options as never, correctIndex: q.correctIndex, sortOrder: q.sortOrder })),
        });
      }
      return updated;
    });
  }

  async assign(actor: Actor, courseId: string, employeeIds: string[], dueDate?: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can assign courses');
    for (const employeeId of employeeIds) {
      await this.prisma.trainingAssignment.upsert({
        where: { courseId_employeeId: { courseId, employeeId } },
        create: { courseId, employeeId, assignedById: actor.userId, dueDate: dueDate ? new Date(dueDate) : null },
        update: { dueDate: dueDate ? new Date(dueDate) : null },
      }).catch(() => {});
    }
    return { ok: true };
  }

  // ── attempts ─────────────────────────────────────────────────
  /**
   * Grade an attempt on the server against the current version's answer key,
   * store it anchored to that version, and generate a certificate PDF on a pass.
   */
  async submit(actor: Actor, courseId: string, answers: number[]) {
    if (!actor.employeeId) throw new BadRequestException('Only employees can take a course');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId } });
    if (!course) throw new NotFoundException('Course not found');
    const questions = await this.prisma.trainingQuestion.findMany({ where: { courseId, version: course.version }, orderBy: { sortOrder: 'asc' } });
    if (!questions.length) throw new BadRequestException('This course has no questions');

    const result = grade(answers ?? [], questions, course.passingScore);
    const prior = await this.prisma.trainingAttempt.count({ where: { courseId, employeeId: actor.employeeId } });

    const attempt = await this.prisma.trainingAttempt.create({
      data: {
        courseId, version: course.version, employeeId: actor.employeeId,
        answers: (answers ?? []) as never, score: result.score, passed: result.passed, attemptNo: prior + 1,
      },
    });

    let certificatePath: string | null = null;
    if (result.passed) {
      const emp = await this.prisma.employee.findUnique({ where: { id: actor.employeeId }, select: { name: true } });
      const pdf = buildCertificatePdf({
        employeeName: emp?.name ?? 'Employee', courseTitle: course.title, version: course.version,
        score: result.score, date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }),
        certificateId: attempt.id.slice(-8).toUpperCase(),
      });
      const { path } = await this.storage.savePrivate({ buffer: pdf, originalname: `certificate-${attempt.id}.pdf`, mimetype: 'application/pdf' }, 'training-certificates');
      certificatePath = path;
      await this.prisma.trainingAttempt.update({ where: { id: attempt.id }, data: { certificatePath } });
    }

    return { attemptId: attempt.id, score: result.score, correct: result.correct, total: result.total, passed: result.passed, hasCertificate: !!certificatePath };
  }

  /** One employee's attempt history — version, score, pass/fail, attempts, certificate. */
  async myHistory(actor: Actor) {
    if (!actor.employeeId) return [];
    return this.attemptsFor(actor.employeeId);
  }

  async attemptsFor(employeeId: string) {
    const rows = await this.prisma.trainingAttempt.findMany({ where: { employeeId }, orderBy: { submittedAt: 'desc' } });
    const courses = await this.prisma.trainingCourse.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.courseId))] } }, select: { id: true, title: true } });
    const cMap = new Map(courses.map((c) => [c.id, c.title]));
    return rows.map((r) => ({
      id: r.id, courseId: r.courseId, courseTitle: cMap.get(r.courseId) ?? '', version: r.version,
      score: r.score, passed: r.passed, attemptNo: r.attemptNo, submittedAt: r.submittedAt, hasCertificate: !!r.certificatePath,
    }));
  }

  async certificate(attemptId: string): Promise<{ path: string; name: string }> {
    const a = await this.prisma.trainingAttempt.findUnique({ where: { id: attemptId }, select: { certificatePath: true } });
    if (!a?.certificatePath) throw new NotFoundException('No certificate for this attempt');
    return { path: a.certificatePath, name: `certificate-${attemptId}.pdf` };
  }
}
