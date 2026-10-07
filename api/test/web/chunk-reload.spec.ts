import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  alreadyReloaded, isChunkLoadError, reloadForStaleBuild,
} from '../../../web/src/utils/chunkReload';

/**
 * The page that broke every time we deployed (2026-10-07).
 *
 * Found in the production logs, not reported: `404 /assets/mui-TFlRViWR.js` — a chunk filename from
 * a build that no longer exists. Someone had the app open, we deployed, the old files were
 * replaced, and the moment they opened a route they had not visited yet the lazy import 404'd.
 * There are 105 lazy routes and we deployed five times that day.
 *
 * What they saw was the generic "A display error occurred" with a **Try again** button that cannot
 * ever work: retrying re-imports the same missing URL and fails again, forever. Only "Reload page"
 * helped, and nothing said so.
 *
 * The fix reloads once. ONCE is the entire safety story, so most of this file is about not looping.
 */

const beforeEachStore = () => {
  const store = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  return store;
};

const throwingStore = () => {
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  };
};

describe('recognising the failure', () => {
  it.each([
    ['Chrome / Edge', 'Failed to fetch dynamically imported module: https://x/assets/mui-AbC.js'],
    ['Firefox', 'error loading dynamically imported module'],
    ['Safari', 'Importing a module script failed.'],
    ['Vite preload', 'Unable to preload CSS for /assets/x.css'],
    ['webpack', 'Loading chunk 42 failed.'],
  ])('%s', (_engine, message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
  });

  it('webpack’s named error, which carries no useful message', () => {
    const e = new Error('nope');
    e.name = 'ChunkLoadError';
    expect(isChunkLoadError(e)).toBe(true);
  });

  it('leaves ordinary render errors alone', () => {
    for (const m of ["Cannot read properties of undefined (reading 'c')", 'Network Error', '']) {
      expect(isChunkLoadError(new Error(m))).toBe(false);
    }
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError({ weird: true })).toBe(false);
  });
});

describe('reloading exactly once', () => {
  beforeEach(() => { beforeEachStore(); });

  it('reloads the first time', () => {
    let reloads = 0;
    expect(reloadForStaleBuild(() => { reloads++; }, 1_000)).toBe(true);
    expect(reloads).toBe(1);
  });

  it('refuses the second time in the same tab — this is the loop guard', () => {
    let reloads = 0;
    reloadForStaleBuild(() => { reloads++; }, 1_000);
    expect(reloadForStaleBuild(() => { reloads++; }, 2_000)).toBe(false);
    expect(reloads).toBe(1);
  });

  it('allows another attempt once the cooldown has passed', () => {
    let reloads = 0;
    reloadForStaleBuild(() => { reloads++; }, 1_000);
    reloadForStaleBuild(() => { reloads++; }, 1_000 + 60_001);
    expect(reloads).toBe(2);
  });

  it('records the attempt BEFORE reloading', () => {
    // Recording afterwards would never run: the page is already going away.
    const store = beforeEachStore();
    reloadForStaleBuild(() => { expect(store.get('chunk-reload-at')).toBe('1000'); }, 1_000);
  });
});

describe('when the tab cannot remember', () => {
  it('does NOT reload, because it could never stop', () => {
    // A private window or blocked site data makes sessionStorage throw. Reloading anyway would
    // forget the attempt, fail on the same chunk, and reload forever — far worse than the dead end
    // this fixes. The person gets a button instead.
    throwingStore();
    let reloads = 0;
    expect(reloadForStaleBuild(() => { reloads++; }, 1_000)).toBe(false);
    expect(reloads).toBe(0);
  });

  it('nor when the write silently does not stick', () => {
    (globalThis as { sessionStorage?: unknown }).sessionStorage = {
      getItem: () => null,       // Safari in some modes: accepts the write, stores nothing
      setItem: () => undefined,
    };
    let reloads = 0;
    expect(reloadForStaleBuild(() => { reloads++; }, 1_000)).toBe(false);
    expect(reloads).toBe(0);
  });

  it('treats an unreadable store as "never reloaded" rather than throwing', () => {
    throwingStore();
    expect(alreadyReloaded(1_000)).toBe(false);
  });

  it('survives a corrupt stored value', () => {
    const store = beforeEachStore();
    store.set('chunk-reload-at', 'not-a-number');
    expect(alreadyReloaded(1_000)).toBe(false);
  });
});

describe('what the boundary does with it', () => {
  const SRC = readFileSync(
    join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'ErrorBoundary.tsx'), 'utf8',
  );

  it('reloads from componentDidCatch, not from the pure state computation', () => {
    const derived = /static getDerivedStateFromError[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';
    expect(derived).toContain('isChunkLoadError(error)');
    expect(derived).not.toContain('reloadForStaleBuild');
    expect(SRC).toContain('if (isChunkLoadError(error)) reloadForStaleBuild();');
  });

  it('offers no "Try again" on a stale build — the one button that cannot work', () => {
    const stale = /if \(this\.state\.stale\)[\s\S]*?\n    }/.exec(SRC)?.[0] ?? '';
    expect(stale).toContain('A new version is available');
    // The BUTTON, not the word: this branch's own comment explains why there is no "Try again",
    // and an unanchored match found the explanation instead of the markup.
    expect(stale).not.toContain('>Try again<');
    expect(stale).toContain('window.location.reload()');
  });

  it('and still shows the ordinary error page for everything else', () => {
    expect(SRC).toContain('A display error occurred');
  });
});
