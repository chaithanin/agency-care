import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { PrismaService } from '../prisma/prisma.service';
import { geminiModel } from '../common/gemini-model';
import {
  buildContext, refusalFor, offTopicFor, redact, unknownCitations, estimateTokens, KNOWLEDGE_TOKENS,
} from './assistant.rules';
import { askViaRelay } from './gemini-call';

/**
 * Today is the Bangkok day (owner, 2026-11-19): the daily ceiling resets at Thai midnight, not at
 * 07:00. `asked_at` is a TIMESTAMP(3) holding UTC, so Bangkok's midnight is converted back to a UTC
 * wall-clock value before the comparison. Written in SQL rather than taken from common/day-range,
 * because this module may import nothing outside its allow-list (test/assistant/isolation.spec.ts).
 */
const SINCE_BANGKOK_MIDNIGHT =
  `(date_trunc('day', NOW() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok' AT TIME ZONE 'UTC')`;

/**
 * The employee assistant (owner, 2026-10-27: "AI เชทสำหรับช่วยพนักงานทำงาน").
 *
 * It answers questions about how the application works, from a reference generated out of the
 * application's own menu. It has NO access to business data — no customer, deal, agency,
 * commission or employee record is ever fetched here, which is why this file imports nothing from
 * any business module and a test enforces that.
 *
 * ## Every call is logged, including the ones that work
 *
 * The three older Gemini features log only on failure, which is why "is the AI working?" could not
 * be answered from thirty days of logs: no errors and no successes look identical. This one logs
 * both, with the model, the token counts and the latency, so the question is answerable from the
 * log line instead of by asking somebody to try it.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(private config: ConfigService, private prisma: PrismaService) {}

  /** Switched off until the owner turns it on; absent flag means off. */
  enabled(): boolean {
    return this.config.get('ASSISTANT_ENABLED') === 'true' && !!this.config.get('GEMINI_API_KEY');
  }

  /** Tokens the whole service may spend in a day before it refuses. Generous; the point is a loop. */
  private dailyCeiling(): number {
    const n = Number(this.config.get('ASSISTANT_DAILY_TOKEN_CEILING'));
    return Number.isFinite(n) && n > 0 ? n : 2_000_000;
  }

  private client(): GoogleGenAI | null {
    const apiKey = this.config.get('GEMINI_API_KEY');
    return apiKey ? new GoogleGenAI({ apiKey }) : null;
  }

  /** Tokens already spent today, from the questions table. */
  private async spentToday(): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<{ sum: bigint | null }[]>(
      `SELECT COALESCE(SUM("tokens_in" + "tokens_out"),0)::bigint AS sum FROM "assistant_questions" WHERE "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
    ).catch(() => [{ sum: BigInt(0) }]);
    return Number(r?.[0]?.sum ?? 0);
  }

  private async record(row: {
    userId?: string; question: string; refused: boolean; reason?: string | null;
    tokensIn: number; tokensOut: number; latencyMs: number; model: string;
  }) {
    const keepText = this.config.get('ASSISTANT_STORE_QUESTIONS') !== 'false';
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "assistant_questions"
        ("id","user_id","asked_at","question_redacted","refused","refusal_reason","tokens_in","tokens_out","latency_ms","model")
       VALUES (gen_random_uuid()::text,$1,NOW(),$2,$3,$4,$5,$6,$7,$8)`,
      row.userId ?? null,
      keepText ? redact(row.question) : null,
      row.refused,
      row.reason ?? null,
      row.tokensIn,
      row.tokensOut,
      row.latencyMs,
      row.model,
    ).catch((e) => this.logger.warn(`assistant usage not recorded: ${(e as Error).message}`));
  }

  async ask(question: string, userId?: string): Promise<{
    answer: string; refused: boolean; reason?: string; model: string; tokensIn: number; tokensOut: number;
  }> {
    const model = geminiModel(this.config);
    const started = Date.now();

    // The cheapest refusal is the one that never calls the model. Off-topic is checked first
    // because such a question has nowhere to be sent — there is no screen that answers
    // "what is the weather". The prompt declines the rest; this only catches the common cases.
    const refusal = offTopicFor(question) ?? refusalFor(question);
    if (refusal) {
      await this.record({ userId, question, refused: true, reason: refusal.reason, tokensIn: 0, tokensOut: 0, latencyMs: Date.now() - started, model });
      this.logger.log(`assistant refused (${refusal.reason}) in ${Date.now() - started}ms`);
      return { answer: refusal.message, refused: true, reason: refusal.reason, model, tokensIn: 0, tokensOut: 0 };
    }

    const ceiling = this.dailyCeiling();
    const spent = await this.spentToday();
    if (spent >= ceiling) {
      // Not about the bill - an unbounded loop here is a denial of service against everyone else's
      // page loads on an instance with one vCPU.
      this.logger.warn(`assistant daily ceiling reached: ${spent} >= ${ceiling} tokens`);
      return { answer: 'The assistant has reached its limit for today. Please try again tomorrow.', refused: true, reason: 'daily ceiling', model, tokensIn: 0, tokensOut: 0 };
    }

    const ai = this.client();
    const ctx = buildContext(question);
    if (!ai) {
      return { answer: 'The assistant is not configured yet.', refused: true, reason: 'no api key', model, tokensIn: 0, tokensOut: 0 };
    }

    try {
      // Through the Singapore relay where one is configured, because Hong Kong - where this runs -
      // is not on the Gemini API's supported list. See gemini-call.ts for the whole story.
      const relay = this.config.get<string>('GEMINI_RELAY_URL');
      const answer = relay
        ? await askViaRelay(relay, { model, system: ctx.system, question: ctx.question })
        : (await ai.models.generateContent({
            model,
            contents: ctx.question,
            config: { systemInstruction: ctx.system },
          })).text?.trim() ?? '';
      const latencyMs = Date.now() - started;
      const tokensOut = estimateTokens(answer);

      // An invented screen path is the one kind of "confidently wrong" that can be checked
      // mechanically, so it is - and it is logged rather than hidden, because the golden set needs
      // to know how often it happens.
      const invented = unknownCitations(answer);
      if (invented.length) this.logger.warn(`assistant cited unknown paths: ${invented.join(' ')}`);

      await this.record({ userId, question, refused: false, tokensIn: ctx.tokensIn, tokensOut, latencyMs, model });
      this.logger.log(`assistant answered with ${model} in ${latencyMs}ms (~${ctx.tokensIn} in, ~${tokensOut} out, reference ${KNOWLEDGE_TOKENS})`);

      return { answer: answer || 'I could not find an answer to that.', refused: !answer, model, tokensIn: ctx.tokensIn, tokensOut };
    } catch (e) {
      const latencyMs = Date.now() - started;
      this.logger.error(`assistant call failed with ${model} after ${latencyMs}ms: ${(e as Error).message}`);
      await this.record({ userId, question, refused: true, reason: 'call failed', tokensIn: 0, tokensOut: 0, latencyMs, model });
      return { answer: 'The assistant could not answer just now. Please try again.', refused: true, reason: 'call failed', model, tokensIn: 0, tokensOut: 0 };
    }
  }

  /** What has been spent today, for the admin screen and for the go-live condition on cost. */
  async usage() {
    const spent = await this.spentToday();
    const ceiling = this.dailyCeiling();
    const rows = await this.prisma.$queryRawUnsafe<{ n: bigint; refused: bigint }[]>(
      `SELECT COUNT(*)::bigint AS n, COUNT(*) FILTER (WHERE "refused")::bigint AS refused
         FROM "assistant_questions" WHERE "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
    ).catch(() => [{ n: BigInt(0), refused: BigInt(0) }]);
    return {
      today: { questions: Number(rows?.[0]?.n ?? 0), refused: Number(rows?.[0]?.refused ?? 0), tokens: spent },
      ceiling,
      model: geminiModel(this.config),
      referenceTokens: KNOWLEDGE_TOKENS,
    };
  }

  /** The 90-day rule from the owner's answer: questions are kept, then deleted. */
  async sweepOldQuestions(): Promise<number> {
    const days = Number(this.config.get('ASSISTANT_QUESTION_RETENTION_DAYS')) || 90;
    const r = await this.prisma.$executeRawUnsafe(
      `DELETE FROM "assistant_questions" WHERE "asked_at" < NOW() - ($1 || ' days')::interval`,
      String(days),
    ).catch(() => 0);
    // Logged even when it deletes nothing: a sweep that says "deleted 0" every day is how a broken
    // one is noticed. Two scheduled jobs in this project failed silently for want of this line.
    this.logger.log(`assistant question sweep: deleted ${r} older than ${days} days`);
    return Number(r);
  }
}
