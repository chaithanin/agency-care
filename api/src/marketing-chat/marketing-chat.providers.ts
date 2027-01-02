import { generate } from '../assistant/gemini-call';
import { DEFAULT_GEMINI_MODEL, geminiModel } from '../common/gemini-model';

/**
 * The three AIs the Marketing chat can ask (owner, 2027-01-02: "Gemini (already connected)", "ChatGPT
 * too", "Claude too"), picked as chips at the top of the chat.
 *
 * Each is called with Node's own `fetch`, no SDK package (none can be added here): Gemini through the
 * call the assistant and the search agent already use (the Singapore relay on Cloud Run), ChatGPT
 * through OpenAI's Responses API and Claude through Anthropic's Messages API.
 *
 * An AI whose key is not on the service is "Not connected yet - add the key": its chip cannot be
 * picked, and the server refuses it too. The keys are optional secrets in deploy.ps1:
 *   OPENAI_API_KEY    <- Secret Manager `agency-openai-api-key`
 *   ANTHROPIC_API_KEY <- Secret Manager `agency-anthropic-api-key`
 */

export const PROVIDERS = ['gemini', 'openai', 'claude'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (v: unknown): v is Provider => (PROVIDERS as readonly unknown[]).includes(v);

/**
 * Every model name in one place. Each can be changed on the service without a code change (the env
 * name beside it); unset, the name here is used. Gemini keeps the app's one Gemini setting.
 */
export const MODELS = {
  gemini: { env: 'GEMINI_MODEL', fallback: DEFAULT_GEMINI_MODEL },
  // OpenAI's models page (2027-01-02) names GPT-6.3 Astra as the one to start with
  openai: { env: 'OPENAI_MODEL', fallback: 'gpt-6.3-astra' },
  // Claude Opus 5.6: needs the Anthropic organisation on 30-day data retention (not zero retention)
  claude: { env: 'ANTHROPIC_MODEL', fallback: 'claude-opus-5-6' },
} as const;

/** What each AI needs, and the words its chip shows. */
export const PROVIDER_INFO: Record<Provider, { name: string; keys: readonly string[]; secret: string }> = {
  gemini: { name: 'Gemini', keys: ['GEMINI_API_KEY', 'GEMINI_RELAY_URL'], secret: 'agency-gemini-key' },
  openai: { name: 'ChatGPT', keys: ['OPENAI_API_KEY'], secret: 'agency-openai-api-key' },
  claude: { name: 'Claude', keys: ['ANTHROPIC_API_KEY'], secret: 'agency-anthropic-api-key' },
};

export const NOT_CONNECTED = 'Not connected yet - add the key';

/** Reads one setting: a Nest ConfigService's `get`, or a plain env object in a test. */
export type Settings = (key: string) => string | undefined;

const setting = (get: Settings, key: string) => {
  const v = get(key);
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

export function modelOf(p: Provider, get: Settings): string {
  if (p === 'gemini') return geminiModel({ get: (k: string) => get(k) });
  return setting(get, MODELS[p].env) ?? MODELS[p].fallback;
}

export function connected(p: Provider, get: Settings): boolean {
  return PROVIDER_INFO[p].keys.some((k) => !!setting(get, k));
}

export interface ProviderStatus { id: Provider; name: string; connected: boolean; note: string | null; model: string | null }

/** The chips: all three, each saying whether it can be asked. The model name shows only when connected. */
export function providerList(get: Settings): ProviderStatus[] {
  return PROVIDERS.map((id) => {
    const on = connected(id, get);
    return { id, name: PROVIDER_INFO[id].name, connected: on, note: on ? null : NOT_CONNECTED, model: on ? modelOf(id, get) : null };
  });
}

/** A failure the person reads: always in words, never a stack. */
export class ProviderError extends Error {
  constructor(public readonly provider: Provider, message: string) { super(message); this.name = 'ProviderError'; }
}

const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The words an API sent back with its error, or the HTTP status when it sent none. */
export function errorWords(body: unknown, status: number): string {
  const b = (body ?? {}) as { error?: { message?: unknown } | string; message?: unknown };
  const msg = typeof b.error === 'string' ? b.error : b.error?.message ?? b.message;
  const words = clip(msg, 240);
  if (words) return words;
  if (status === 401) return 'the key was refused (401)';
  if (status === 403) return 'access was refused (403)';
  if (status === 429) return 'too many requests or no credit left (429)';
  return `it answered HTTP ${status}`;
}

/** An https base URL from the settings (a relay, later), or the API's own. */
function baseOf(get: Settings, key: string, fallback: string): string {
  const v = setting(get, key);
  if (!v) return fallback;
  try { const u = new URL(v); if (u.protocol === 'https:') return v.replace(/\/+$/, ''); } catch { /* the API's own */ }
  return fallback;
}

type Fetch = typeof fetch;
const TIMEOUT_MS = 90_000;

async function post(p: Provider, f: Fetch, url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const name = PROVIDER_INFO[p].name;
  let res: Response;
  try {
    res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const err = e as { name?: string; message?: string };
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new ProviderError(p, `${name} took too long to answer. Try again, or pick another AI.`);
    throw new ProviderError(p, `${name} could not be reached: ${clip(err?.message, 200) || 'no connection'}.`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ProviderError(p, `${name} did not answer: ${errorWords(data, res.status)}.`);
  return data;
}

/** ChatGPT: OpenAI's Responses API, asked for one JSON object. */
async function askOpenAI(get: Settings, f: Fetch, system: string, prompt: string): Promise<string> {
  const key = setting(get, 'OPENAI_API_KEY');
  if (!key) throw new ProviderError('openai', `ChatGPT is ${NOT_CONNECTED.toLowerCase()}.`);
  const data = await post('openai', f, `${baseOf(get, 'OPENAI_BASE_URL', 'https://api.openai.com')}/v1/responses`, { authorization: `Bearer ${key}` }, {
    model: modelOf('openai', get),
    instructions: system,
    input: prompt,
    text: { format: { type: 'json_object' } },
    max_output_tokens: 8000,
  }) as { status?: string; output_text?: unknown; output?: { type?: string; content?: { type?: string; text?: unknown; refusal?: unknown }[] }[]; incomplete_details?: { reason?: string } };
  const parts = (data?.output ?? []).flatMap((o) => (o?.type === 'message' ? o.content ?? [] : []));
  const text = typeof data?.output_text === 'string' && data.output_text.trim()
    ? data.output_text
    : parts.filter((c) => c?.type === 'output_text' && typeof c.text === 'string').map((c) => c.text as string).join('');
  if (text.trim()) return text.trim();
  const refusal = parts.find((c) => c?.type === 'refusal');
  if (refusal) throw new ProviderError('openai', `ChatGPT declined this request${clip(refusal.refusal, 160) ? `: ${clip(refusal.refusal, 160)}` : ''}.`);
  if (data?.status === 'incomplete') throw new ProviderError('openai', `ChatGPT's answer was cut off (${clip(data.incomplete_details?.reason, 60) || 'incomplete'}). Ask for something shorter.`);
  throw new ProviderError('openai', 'ChatGPT answered with nothing.');
}

/**
 * Claude: Anthropic's Messages API. Opus 5.6 always thinks; its effort is set here (medium). The
 * server-side fallback is on, so a request its safety check declines is answered by the model
 * Anthropic picks for that case instead of coming back empty.
 */
async function askClaude(get: Settings, f: Fetch, system: string, prompt: string): Promise<string> {
  const key = setting(get, 'ANTHROPIC_API_KEY');
  if (!key) throw new ProviderError('claude', `Claude is ${NOT_CONNECTED.toLowerCase()}.`);
  const data = await post('claude', f, `${baseOf(get, 'ANTHROPIC_BASE_URL', 'https://api.anthropic.com')}/v1/messages`, {
    'x-api-key': key,
    'anthropic-version': '2026-10-21',
    'anthropic-beta': 'server-side-fallback-2026-07-01',
  }, {
    model: modelOf('claude', get),
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'medium' },
    fallbacks: 'default',
  }) as { stop_reason?: string; content?: { type?: string; text?: unknown }[] };
  if (data?.stop_reason === 'refusal') throw new ProviderError('claude', 'Claude declined this request. Try other words, or pick another AI.');
  const text = (data?.content ?? []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string).join('').trim();
  if (!text && data?.stop_reason === 'max_tokens') throw new ProviderError('claude', 'Claude\'s answer was cut off. Ask for something shorter.');
  if (!text) throw new ProviderError('claude', 'Claude answered with nothing.');
  return text;
}

/** Gemini: the call the rest of the app makes (the Singapore relay on Cloud Run, the key on a computer). */
async function askGemini(get: Settings, system: string, prompt: string): Promise<string> {
  try {
    return await generate({
      relayUrl: setting(get, 'GEMINI_RELAY_URL') ?? null,
      apiKey: setting(get, 'GEMINI_API_KEY') ?? null,
      model: modelOf('gemini', get), system, prompt, json: true,
    });
  } catch (e) {
    throw new ProviderError('gemini', `Gemini did not answer: ${clip((e as Error)?.message, 200) || 'no reason given'}.`);
  }
}

/** Ask one AI. Refuses an AI that is not connected before anything is sent. */
export async function askProvider(p: Provider, q: { system: string; prompt: string }, get: Settings, f: Fetch = globalThis.fetch): Promise<{ text: string; model: string }> {
  if (!connected(p, get)) throw new ProviderError(p, `${PROVIDER_INFO[p].name} is ${NOT_CONNECTED.toLowerCase()}.`);
  const model = modelOf(p, get);
  const text = p === 'gemini' ? await askGemini(get, q.system, q.prompt)
    : p === 'openai' ? await askOpenAI(get, f, q.system, q.prompt)
      : await askClaude(get, f, q.system, q.prompt);
  return { text, model };
}
