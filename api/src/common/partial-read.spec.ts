import { ReadTally } from './partial-read';

/**
 * CRM 360 wrote `.catch(() => [])` on every one of its own source reads — office visits, deals,
 * customers, the stage list — so a failed query became an empty list, and an empty list became a
 * zero on screen. Under a page header that says "EVERY FIGURE ON THIS PAGE IS LIVE", and those
 * zeros then went out through its PDF and CSV exports as fact.
 *
 * The instance is small and Prisma runs with a pool of one, so a read failing under load is an
 * ordinary event here rather than a disaster. Swallowing it is still right — one bad query should
 * not blank a dashboard somebody is reading. Saying nothing about it was not.
 */

const fail = () => Promise.reject(new Error('pool exhausted'));

describe('a read that succeeded', () => {
  it('answers with its rows and leaves the tally clean', async () => {
    const t = new ReadTally();
    expect(await t.of('office visits', Promise.resolve([1, 2]), [])).toEqual([1, 2]);
    expect(t.incomplete).toBe(false);
    expect(t.missing).toEqual([]);
  });

  it('reports nothing missing in its status', async () => {
    const t = new ReadTally();
    await t.of('deals', Promise.resolve([]), []);
    expect(t.status).toEqual({ incomplete: false, missing: [] });
  });

  it('an empty result is not a failure', async () => {
    // a period with no visits is an answer, not a problem — the two must not look alike
    const t = new ReadTally();
    expect(await t.of('office visits', Promise.resolve([]), [])).toEqual([]);
    expect(t.incomplete).toBe(false);
  });
});

describe('a read that failed', () => {
  it('answers with the fallback rather than throwing', async () => {
    const t = new ReadTally();
    expect(await t.of('office visits', fail(), [])).toEqual([]);
  });

  it('is recorded, by the name a reader would use', async () => {
    const t = new ReadTally();
    await t.of('office visits', fail(), []);
    expect(t.missing).toEqual(['office visits']);
    expect(t.incomplete).toBe(true);
  });

  it('is named once however many of its reads failed', async () => {
    // the team's members are read twice; one banner should not say it twice
    const t = new ReadTally();
    await t.of("the team's members", fail(), []);
    await t.of("the team's members", fail(), []);
    expect(t.missing).toEqual(["the team's members"]);
  });

  it('keeps every distinct part that went missing, in order', async () => {
    const t = new ReadTally();
    await t.of('office visits', fail(), []);
    await t.of('deals', fail(), []);
    expect(t.missing).toEqual(['office visits', 'deals']);
  });
});

describe('the catch handlers, for a read that already had one', () => {
  it('emptyOn records the failure and answers with an empty list', async () => {
    const t = new ReadTally();
    const rows = await Promise.reject(new Error('boom')).catch(t.emptyOn('deals'));
    expect(rows).toEqual([]);
    expect(t.missing).toEqual(['deals']);
  });

  it('nullOn records it and answers with null', async () => {
    const t = new ReadTally();
    const row = await Promise.reject(new Error('boom')).catch(t.nullOn("the salesperson's record"));
    expect(row).toBeNull();
    expect(t.missing).toEqual(["the salesperson's record"]);
  });

  it('does not fire when the read succeeds', async () => {
    const t = new ReadTally();
    const rows = await Promise.resolve([1]).catch(t.emptyOn('deals'));
    expect(rows).toEqual([1]);
    expect(t.incomplete).toBe(false);
  });

  it('works detached from the tally, because the call site passes the handler along', async () => {
    // `.catch(t.emptyOn('x'))` hands the function over — it has to keep its own `this`
    const t = new ReadTally();
    const handler = t.emptyOn('deals');
    handler(new Error('boom'));
    expect(t.missing).toEqual(['deals']);
  });
});

describe('what it tells the caller', () => {
  it('never invents a count of the rows it did not get', async () => {
    const t = new ReadTally();
    await t.of('deals', fail(), []);
    expect(Object.keys(t.status).sort()).toEqual(['incomplete', 'missing']);
  });

  it('logs the failure when given a logger, so it is not only on screen', async () => {
    const warn = jest.fn();
    const t = new ReadTally({ warn } as never, 'CRM 360');
    await t.of('deals', fail(), []);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('CRM 360: could not read deals'));
  });

  it('works without a logger at all', async () => {
    const t = new ReadTally();
    await expect(t.of('deals', fail(), [])).resolves.toEqual([]);
  });
});
