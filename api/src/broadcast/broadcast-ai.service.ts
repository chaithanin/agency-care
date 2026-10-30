import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { geminiModel } from '../common/gemini-model';
import { generate } from '../assistant/gemini-call';

/**
 * "Draft with AI" on the Broadcast page (owner, 2026-10-30).
 *
 * ## What this replaces
 *
 * The button called `POST /analytics/ai-chat`, a route that exists nowhere — the analytics
 * controller declares exactly one, `POST insights`. So it has never worked. Worse than a plain
 * failure: its catch said *"AI is not available right now … try again later"*, which reads as a
 * passing outage, so anyone who pressed it would come back tomorrow to the same thing. Found by
 * sweeping every path the web calls against every route the controllers declare.
 *
 * ## Why not `/assistant/ask`, which already exists and already uses the relay
 *
 * Because the assistant is a help desk for the application, not a copywriter, and its own system
 * prompt says so: *"WORK ONLY … if the question is about anything else — … writing code or
 * homework — decline"*, *"Answer only from the reference below"*, *"Be brief. Two or three
 * sentences is usually enough."* A request to write a 200-word announcement is off-topic by that
 * prompt's own rule and capped at three sentences if it somehow passed. It would also be charged
 * against the assistant's daily token ceiling, which exists for help queries.
 *
 * There is a subtler trap in that endpoint too: it returns `{ answer, refused }`, and on a refusal
 * the refusal text is what sits in `answer`. A caller that reads `answer` without checking
 * `refused` would paste "The assistant is not configured yet" into a broadcast.
 *
 * So this is its own service, built like `SocialAiService` — same `generate()`, same relay, its
 * own prompt.
 *
 * ## The guard matters more here than in social copy
 *
 * A broadcast goes out over LINE to real customers, employees or agencies. A model that invents a
 * discount, a date or an opening time does not produce an awkward caption; it produces a promise
 * somebody has to honour. So the prompt may use only what it is given, and the draft is returned
 * for a person to edit and approve — it is never sent from here.
 */
@Injectable()
export class BroadcastAiService {
  private readonly logger = new Logger(BroadcastAiService.name);
  constructor(private config: ConfigService) {}

  /** A relay counts on its own: it holds the key, so this service does not need one. */
  isEnabled(): boolean {
    return !!this.config.get('GEMINI_API_KEY') || !!this.config.get('GEMINI_RELAY_URL');
  }

  private readonly guard = [
    'You write internal and customer announcements for a Thai real-estate company, to be sent over',
    'LINE. Write the announcement only — no preamble, no sign-off block, no markdown, no quotes',
    'around it, no "Here is your announcement".',
    '',
    'STRICT RULES:',
    '1. Use ONLY the facts given to you. Never invent a price, a discount, a promotion, a date, a',
    '   time, a place, a phone number, a name or a quantity. If a detail is not supplied, leave it',
    '   out rather than filling it in — a broadcast is a promise somebody has to keep.',
    '2. If the brief is too thin to write from, say so in one line instead of inventing a message.',
    '3. Write in the language of the title.',
    '4. Keep it under 200 words, and short enough to read on a phone.',
  ].join('\n');

  /**
   * Returns the draft, or null when AI is not configured or the call failed — the caller turns
   * that into an honest message rather than a half-written broadcast.
   */
  async draft(input: { title: string; type?: string; audience?: string; notes?: string }): Promise<string | null> {
    if (!this.isEnabled()) return null;
    const title = input.title?.trim();
    if (!title) return null;

    const facts = [
      `Title: ${title}`,
      input.type ? `Kind of announcement: ${input.type}` : null,
      input.audience ? `Who will receive it: ${input.audience}` : null,
      input.notes?.trim() ? `Points to include:\n${input.notes.trim()}` : null,
    ].filter(Boolean).join('\n');

    const model = geminiModel(this.config);
    const started = Date.now();
    try {
      const text = await generate({
        relayUrl: this.config.get<string>('GEMINI_RELAY_URL'),
        apiKey: this.config.get<string>('GEMINI_API_KEY'),
        model,
        system: this.guard,
        prompt: `Write the announcement from these facts, and nothing beyond them.\n\n${facts}`,
      });
      // Logged on SUCCESS as well as failure. Logging only failures is how a feature that never
      // worked looked exactly like a feature nobody used, for thirty days.
      this.logger.log(`broadcast AI draft ok with ${model} in ${Date.now() - started}ms, ${text.length} chars`);
      return text.trim() || null;
    } catch (e) {
      this.logger.warn(`broadcast AI draft failed with ${model} after ${Date.now() - started}ms: ${(e as Error)?.message}`);
      return null;
    }
  }
}
