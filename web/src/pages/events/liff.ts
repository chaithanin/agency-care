/**
 * Optional LIFF sign-in for the public registration page. Active only when VITE_EVENTS_LIFF_ID is set at build time.
 * The ID token is sent to the server, which verifies it with LINE — the browser never supplies a trusted user id.
 */
type LiffLike = { init(o: { liffId: string }): Promise<void>; isLoggedIn(): boolean; getIDToken(): string | null; getProfile(): Promise<{ displayName: string }> };

const SDK = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
// Agency Care's LineLinkPage already types window.liff; use a local view of it instead of redeclaring.
const L = () => (window as unknown as { liff: LiffLike }).liff;
let pending: Promise<{ idToken: string; displayName?: string } | null> | null = null;

export function getLiffIdentity(): Promise<{ idToken: string; displayName?: string } | null> {
  const liffId = import.meta.env.VITE_EVENTS_LIFF_ID as string | undefined;
  if (!liffId) return Promise.resolve(null);
  pending ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = SDK; s.async = true;
    s.onerror = () => resolve(null);
    s.onload = async () => {
      try {
        await L().init({ liffId });
        if (!L().isLoggedIn()) return resolve(null); // opened outside LINE: register as a normal web guest
        const idToken = L().getIDToken();
        resolve(idToken ? { idToken, displayName: (await L().getProfile().catch(() => null))?.displayName } : null);
      } catch { resolve(null); }
    };
    document.head.appendChild(s);
  });
  return pending;
}
