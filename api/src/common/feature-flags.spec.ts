import { NotFoundException } from '@nestjs/common';
import { featureFlags, respondIoHidden } from './feature-flags';
import { RespondIoHiddenGuard } from './feature-hidden.guard';

/**
 * "I don't want respond.io data showing on the site for now — hide it on every page"
 * (owner, 2026-10-26).
 */

describe('the switch', () => {
  it('is off unless it is set to exactly true', () => {
    for (const v of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      expect(respondIoHidden({ RESPONDIO_HIDDEN: v })).toBe(false);
    }
    expect(respondIoHidden({ RESPONDIO_HIDDEN: 'true' })).toBe(true);
  });

  it('defaults to SHOWING when the variable is absent', () => {
    // a missing variable must never be what hides a working feature
    expect(featureFlags({})).toEqual({ respondIo: true, omnichannel: true });
  });

  it('hides the Omnichannel tab with it, because that tab reads respond.io', () => {
    expect(featureFlags({ RESPONDIO_HIDDEN: 'true' })).toEqual({ respondIo: false, omnichannel: false });
  });
});

describe('the server refuses the data, not just the menu', () => {
  const guard = new RespondIoHiddenGuard();

  it('404s every route while hidden', () => {
    const prev = process.env.RESPONDIO_HIDDEN;
    process.env.RESPONDIO_HIDDEN = 'true';
    try {
      // 404 and not 403: while the feature is off, the honest answer is that there is nothing here
      expect(() => guard.canActivate()).toThrow(NotFoundException);
    } finally {
      if (prev === undefined) delete process.env.RESPONDIO_HIDDEN;
      else process.env.RESPONDIO_HIDDEN = prev;
    }
  });

  it('lets everything through when it is not hidden', () => {
    const prev = process.env.RESPONDIO_HIDDEN;
    delete process.env.RESPONDIO_HIDDEN;
    try {
      expect(guard.canActivate()).toBe(true);
    } finally {
      if (prev !== undefined) process.env.RESPONDIO_HIDDEN = prev;
    }
  });
});
