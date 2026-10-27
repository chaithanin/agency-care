import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { Platform, PLATFORMS } from './providers/social-provider.interface';
import { CAPABILITIES } from './providers/capabilities';
import { geminiModel } from '../common/gemini-model';

// Gemini content assistant — same config surface as analytics.service.ts (GEMINI_API_KEY or
// GEMINI_VERTEX). Guardrail: the model may only use facts provided in `context`; it must NOT invent
// price, promotion, unit counts, or perks. Returns null when AI isn't configured (UI falls back gracefully).
type Action = 'generate' | 'rewrite' | 'shorten' | 'expand' | 'translate' | 'hashtags' | 'cta';

@Injectable()
export class SocialAiService {
  private readonly logger = new Logger(SocialAiService.name);
  constructor(private config: ConfigService) {}

  isEnabled(): boolean {
    return !!this.config.get('GEMINI_API_KEY') || this.config.get('GEMINI_VERTEX') === 'true';
  }

  private client(): GoogleGenAI | null {
    if (this.config.get('GEMINI_VERTEX') === 'true') {
      return new GoogleGenAI({
        vertexai: true,
        project: this.config.get('GCP_PROJECT') || this.config.get('GOOGLE_CLOUD_PROJECT'),
        location: this.config.get('VERTEX_LOCATION') || 'asia-southeast1',
      } as any);
    }
    const apiKey = this.config.get('GEMINI_API_KEY');
    if (!apiKey) return null;
    return new GoogleGenAI({ apiKey });
  }

  private readonly guard =
    'You write social media copy for a Thai real-estate agency. STRICT RULES: only use facts explicitly ' +
    'provided in CONTEXT. Never invent prices, promotions, unit counts, room counts, dates, or special ' +
    'privileges. If a fact is not in CONTEXT, omit it. Keep the brand tone professional and friendly. ' +
    'Match the language of the input unless asked to translate.';

  private async run(system: string, prompt: string): Promise<string | null> {
    const ai = this.client();
    if (!ai) return null;
    try {
      const res = await ai.models.generateContent({
        model: geminiModel(this.config),
        contents: prompt,
        config: { systemInstruction: system },
      });
      return (res.text ?? '').trim() || null;
    } catch (e) {
      this.logger.warn(`Gemini call failed: ${(e as Error)?.message}`);
      return null;
    }
  }

  async assist(action: Action, text: string, context?: Record<string, unknown>, targetLang?: string): Promise<string | null> {
    const ctx = context && Object.keys(context).length ? `\n\nCONTEXT (facts you may use):\n${JSON.stringify(context)}` : '\n\nCONTEXT: (none provided — do not invent facts)';
    const instr: Record<Action, string> = {
      generate: 'Write an engaging social caption based on the brief below.',
      rewrite: 'Rewrite the text below to be more engaging while keeping all facts identical.',
      shorten: 'Shorten the text below; keep the key message and all facts.',
      expand: 'Expand the text below with more detail, but do not add new facts beyond CONTEXT.',
      translate: `Translate the text below into ${targetLang ?? 'English'}, preserving all facts.`,
      hashtags: 'Return 5-10 relevant hashtags (space separated, each starting with #) for the text below. No other text.',
      cta: 'Write one short call-to-action line for the text below (e.g. book a viewing / contact us). Return only the CTA.',
    };
    return this.run(this.guard, `${instr[action]}\n\nINPUT:\n${text}${ctx}`);
  }

  /** Produce a platform-tailored version for each requested platform. Returns { platform: text }. */
  async adaptForPlatforms(text: string, platforms: Platform[], context?: Record<string, unknown>): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const list = platforms.filter((p) => PLATFORMS.includes(p));
    const ctx = context && Object.keys(context).length ? `\nCONTEXT (facts you may use): ${JSON.stringify(context)}` : '\nCONTEXT: none — do not invent facts.';
    for (const p of list) {
      const cap = CAPABILITIES[p];
      const style: Record<Platform, string> = {
        facebook: 'Facebook: friendly, can be longer, 1-2 short paragraphs, a few emojis.',
        instagram: `Instagram: punchy first line, line breaks, up to ~${cap.maxTextChars} chars, end with hashtags.`,
        tiktok: 'TikTok caption: very short, hook-driven, trendy tone, a few hashtags.',
        x: `X/Twitter: must fit ${cap.maxTextChars} characters, concise, at most 1-2 hashtags.`,
      };
      const res = await this.run(this.guard, `Adapt the message for ${p}. ${style[p]}\n\nMESSAGE:\n${text}${ctx}`);
      out[p] = (res ?? text).slice(0, cap.maxTextChars);
    }
    return out;
  }
}
