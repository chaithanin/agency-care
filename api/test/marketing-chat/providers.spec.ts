import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MODELS, NOT_CONNECTED, PROVIDERS, ProviderError, askProvider, connected, errorWords, modelOf, providerList,
} from '../../src/marketing-chat/marketing-chat.providers';
import { DEFAULT_GEMINI_MODEL } from '../../src/common/gemini-model';

/**
 * The three AIs of the Marketing chat (owner, 2027-01-02: Gemini, ChatGPT, Claude), each called with
 * Node's own fetch (no SDK package can be added here), each refused when its key is not on the service,
 * and every failure said in words.
 */

const generate = jest.fn();
jest.mock('../../src/assistant/gemini-call', () => ({ generate: (...a: unknown[]) => generate(...a) }));

const settings = (env: Record<string, string>) => (k: string) => env[k];
const ALL = settings({ GEMINI_RELAY_URL: 'https://relay.example', OPENAI_API_KEY: 'sk-test', ANTHROPIC_API_KEY: 'ak-test' });
const NONE = settings({});

function reply(status: number, body: unknown) {
  return jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response);
}
const sent = (f: jest.Mock) => {
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  return { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)), method: init.method };
};

beforeEach(() => generate.mockReset());

describe('which AIs can be picked', () => {
  it('all three are listed, each connected only with its key', () => {
    expect(PROVIDERS).toEqual(['gemini', 'openai', 'claude']);
    expect(providerList(ALL).map((p) => [p.name, p.connected])).toEqual([['Gemini', true], ['ChatGPT', true], ['Claude', true]]);
    const none = providerList(NONE);
    expect(none.every((p) => !p.connected)).toBe(true);
    expect(none.map((p) => p.note)).toEqual([NOT_CONNECTED, NOT_CONNECTED, NOT_CONNECTED]);
    expect(NOT_CONNECTED).toBe('Not connected yet - add the key');
    // the model name is not shown for an AI that cannot be asked
    expect(none.every((p) => p.model === null)).toBe(true);
  });

  it('Gemini counts as connected through the relay or its key, as the rest of the app', () => {
    expect(connected('gemini', settings({ GEMINI_API_KEY: 'g' }))).toBe(true);
    expect(connected('gemini', settings({ GEMINI_RELAY_URL: 'https://r' }))).toBe(true);
    expect(connected('openai', settings({ OPENAI_API_KEY: '   ' }))).toBe(false);
  });

  it('an AI that is not connected is refused before anything is sent', async () => {
    const f = reply(200, {});
    await expect(askProvider('openai', { system: 's', prompt: 'p' }, NONE, f)).rejects.toThrow(/Not connected yet - add the key/i);
    await expect(askProvider('claude', { system: 's', prompt: 'p' }, NONE, f)).rejects.toBeInstanceOf(ProviderError);
    await expect(askProvider('gemini', { system: 's', prompt: 'p' }, NONE, f)).rejects.toThrow(/not connected/i);
    expect(f).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });
});

describe('the model names live in one place', () => {
  it('each has a default and an env name that changes it', () => {
    expect(modelOf('openai', NONE)).toBe(MODELS.openai.fallback);
    expect(modelOf('claude', NONE)).toBe('claude-opus-5-6');
    expect(modelOf('openai', settings({ OPENAI_MODEL: 'gpt-other' }))).toBe('gpt-other');
    expect(modelOf('claude', settings({ ANTHROPIC_MODEL: 'claude-other' }))).toBe('claude-other');
    expect(modelOf('gemini', NONE)).toBe(DEFAULT_GEMINI_MODEL);
  });

  it('no other file of the chat names a model', () => {
    const dir = join(__dirname, '..', '..', 'src', 'marketing-chat');
    for (const f of ['marketing-chat.service.ts', 'marketing-chat.rules.ts', 'marketing-chat.controller.ts', 'marketing-chat.canva.ts']) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toMatch(/gpt-\d|claude-(opus|sonnet|haiku|fable)|gemini-\d/);
    }
  });
});

describe('ChatGPT: the Responses API over fetch', () => {
  it('sends the instructions, the input and asks for one JSON object, with the key as a bearer', async () => {
    const f = reply(200, { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"tool":"help"}' }] }] });
    const r = await askProvider('openai', { system: 'SYS', prompt: 'ASK' }, ALL, f);
    expect(r).toEqual({ text: '{"tool":"help"}', model: MODELS.openai.fallback });
    const s = sent(f);
    expect(s.url).toBe('https://api.openai.com/v1/responses');
    expect(s.method).toBe('POST');
    expect(s.headers.authorization).toBe('Bearer sk-test');
    expect(s.body).toMatchObject({ model: MODELS.openai.fallback, instructions: 'SYS', input: 'ASK', text: { format: { type: 'json_object' } } });
  });

  it('reads output_text when the API gives it', async () => {
    const f = reply(200, { output_text: '{"tool":"ideas"}' });
    expect((await askProvider('openai', { system: 's', prompt: 'p' }, ALL, f)).text).toBe('{"tool":"ideas"}');
  });

  it('an error is said in the API\'s own words', async () => {
    const f = reply(403, { error: { message: 'Country, region, or territory not supported', type: 'request_forbidden' } });
    await expect(askProvider('openai', { system: 's', prompt: 'p' }, ALL, f)).rejects.toThrow('ChatGPT did not answer: Country, region, or territory not supported.');
  });

  it('a refusal and an empty answer are said too', async () => {
    await expect(askProvider('openai', { system: 's', prompt: 'p' }, ALL, reply(200, { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }] })))
      .rejects.toThrow(/ChatGPT declined this request: No\./);
    await expect(askProvider('openai', { system: 's', prompt: 'p' }, ALL, reply(200, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] })))
      .rejects.toThrow(/cut off \(max_output_tokens\)/);
  });
});

describe('Claude: the Messages API over fetch', () => {
  it('sends the key, the API version, the fallback beta, the system and one user message; effort set, no sampling', async () => {
    const f = reply(200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"tool":"help"}' }] });
    const r = await askProvider('claude', { system: 'SYS', prompt: 'ASK' }, ALL, f);
    expect(r).toEqual({ text: '{"tool":"help"}', model: 'claude-opus-5-6' });
    const s = sent(f);
    expect(s.url).toBe('https://api.anthropic.com/v1/messages');
    expect(s.headers).toMatchObject({ 'x-api-key': 'ak-test', 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' });
    expect(s.body).toMatchObject({ model: 'claude-opus-5-6', system: 'SYS', messages: [{ role: 'user', content: 'ASK' }], output_config: { effort: 'medium' }, fallbacks: 'default' });
    expect(s.body.max_tokens).toBeGreaterThan(1000);
    // Opus 5.6 rejects these: thinking cannot be switched off, no temperature, no prefill
    expect(s.body).not.toHaveProperty('temperature');
    expect(s.body).not.toHaveProperty('thinking');
    expect(s.body.messages).toHaveLength(1);
  });

  it('a refusal is said, not shown as an empty answer', async () => {
    await expect(askProvider('claude', { system: 's', prompt: 'p' }, ALL, reply(200, { stop_reason: 'refusal', content: [] }))).rejects.toThrow(/Claude declined this request/);
  });

  it('an API error is said in its words', async () => {
    const f = reply(400, { type: 'error', error: { type: 'invalid_request_error', message: 'This organization requires 30-day data retention for this model' } });
    await expect(askProvider('claude', { system: 's', prompt: 'p' }, ALL, f)).rejects.toThrow('Claude did not answer: This organization requires 30-day data retention for this model.');
  });

  it('no connection and a timeout are said in words too', async () => {
    const down = jest.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(askProvider('claude', { system: 's', prompt: 'p' }, ALL, down as unknown as typeof fetch)).rejects.toThrow('Claude could not be reached: fetch failed.');
    const slow = jest.fn(async () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; });
    await expect(askProvider('openai', { system: 's', prompt: 'p' }, ALL, slow as unknown as typeof fetch)).rejects.toThrow(/ChatGPT took too long to answer/);
  });

  it('an https base URL may be set (a relay later); anything else is ignored', async () => {
    const f = reply(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] });
    await askProvider('claude', { system: 's', prompt: 'p' }, settings({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://relay.example/' }), f);
    expect(sent(f).url).toBe('https://relay.example/v1/messages');
    const g = reply(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] });
    await askProvider('claude', { system: 's', prompt: 'p' }, settings({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'http://plain.example' }), g);
    expect(sent(g).url).toBe('https://api.anthropic.com/v1/messages');
  });
});

describe('Gemini: the call the rest of the app makes', () => {
  it('goes through generate() with the relay, the model and JSON asked for', async () => {
    generate.mockResolvedValue('{"tool":"help"}');
    const f = reply(200, {});
    const r = await askProvider('gemini', { system: 'SYS', prompt: 'ASK' }, ALL, f);
    expect(r.text).toBe('{"tool":"help"}');
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ relayUrl: 'https://relay.example', model: DEFAULT_GEMINI_MODEL, system: 'SYS', prompt: 'ASK', json: true }));
    expect(f).not.toHaveBeenCalled();
  });

  it('its failure is said in words', async () => {
    generate.mockRejectedValue(new Error('relay answered 502'));
    await expect(askProvider('gemini', { system: 's', prompt: 'p' }, ALL)).rejects.toThrow('Gemini did not answer: relay answered 502.');
  });
});

describe('errorWords', () => {
  it('uses the message, else says what the status means', () => {
    expect(errorWords({ error: { message: 'bad key' } }, 401)).toBe('bad key');
    expect(errorWords(null, 401)).toMatch(/key was refused/);
    expect(errorWords(null, 429)).toMatch(/too many requests/);
    expect(errorWords(null, 500)).toBe('it answered HTTP 500');
  });
});
