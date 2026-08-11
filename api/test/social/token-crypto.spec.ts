import 'reflect-metadata';
import { encryptToken, decryptToken, redact, isTokenKeyConfigured } from '../../src/social/token-crypto';

/**
 * Token security: encryption round-trip + the "never log tokens" redaction guard.
 * No DB, no env key required (falls back to a dev key for the round-trip).
 */
describe('token-crypto', () => {
  it('round-trips a token through encrypt/decrypt', () => {
    const plain = 'ya29.super-secret-access-token';
    const cipher = encryptToken(plain);
    expect(cipher).not.toContain(plain);
    expect(decryptToken(cipher)).toBe(plain);
  });

  it('produces different ciphertext each time (random IV)', () => {
    expect(encryptToken('x')).not.toBe(encryptToken('x'));
  });

  it('fails to decrypt tampered ciphertext (GCM auth tag)', () => {
    const cipher = encryptToken('secret');
    const tampered = Buffer.from(cipher, 'base64');
    tampered[tampered.length - 1] ^= 0xff; // flip a byte
    expect(() => decryptToken(tampered.toString('base64'))).toThrow();
  });

  it('redacts token-shaped object keys', () => {
    const out = redact({ accessToken: 'abc', refresh_token: 'def', name: 'ok', nested: { client_secret: 'zzz', keep: 1 } }) as any;
    expect(out.accessToken).toBe('***');
    expect(out.refresh_token).toBe('***');
    expect(out.name).toBe('ok');
    expect(out.nested.client_secret).toBe('***');
    expect(out.nested.keep).toBe(1);
  });

  it('redacts tokens embedded in query strings', () => {
    expect(redact('code=SECRET&x=1&access_token=ABC')).toBe('code=***&x=1&access_token=***');
  });

  it('reports token key not configured when env is unset', () => {
    const prev = process.env.SOCIAL_TOKEN_KEY;
    delete process.env.SOCIAL_TOKEN_KEY;
    expect(isTokenKeyConfigured()).toBe(false);
    if (prev) process.env.SOCIAL_TOKEN_KEY = prev;
  });
});
