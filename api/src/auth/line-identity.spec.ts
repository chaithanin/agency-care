import { decideIdentity, isLineUserId } from './line-identity';

const REAL = 'U1234567890abcdef1234567890abcdef';
const OTHER = 'Uffffffffffffffffffffffffffffffff';

describe('isLineUserId', () => {
  it('accepts a real id and rejects anything else', () => {
    expect(isLineUserId(REAL)).toBe(true);
    for (const bad of ['', 'U123', 'not-an-id', `${REAL}0`, null, 7]) expect(isLineUserId(bad)).toBe(false);
  });
});

describe('decideIdentity', () => {
  it('uses the id LINE verified, even when the page claimed a different one', () => {
    const r = decideIdentity({ idTokenClaims: { sub: REAL }, claimedLineUserId: OTHER, strict: false });
    expect(r).toEqual({ lineUserId: REAL, source: 'verified' });
  });

  it('refuses a verified id that does not look like a LINE id', () => {
    const r = decideIdentity({ idTokenClaims: { sub: 'nonsense' }, strict: false });
    expect(r.lineUserId).toBeUndefined();
    expect(r.error).toBeTruthy();
  });

  it('falls back to the claimed id while old pages are still in use', () => {
    const r = decideIdentity({ claimedLineUserId: REAL, strict: false });
    expect(r).toEqual({ lineUserId: REAL, source: 'claimed' });
  });

  it('refuses an unusable claimed id', () => {
    expect(decideIdentity({ claimedLineUserId: ' ', strict: false }).error).toBeTruthy();
  });

  it('in strict mode, nothing but a verified token is accepted', () => {
    const r = decideIdentity({ claimedLineUserId: REAL, strict: true });
    expect(r.lineUserId).toBeUndefined();
    expect(r.error).toContain('reopen it from Agency Care');
  });
});
