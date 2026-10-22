/**
 * Reads that are allowed to fail, without the page pretending they returned nothing.
 *
 * A report service that writes `.catch(() => [])` on its own source data turns a failed query into
 * an empty list, and an empty list into a zero on screen. CRM 360 did that on every one of its
 * primary reads — office visits, deals, leads, the stage list — so a database hiccup rendered the
 * whole dashboard as zeros, under a page whose own header says "EVERY FIGURE ON THIS PAGE IS LIVE",
 * and those zeros then went out through its PDF and CSV exports as fact.
 *
 * This is not theoretical here: the instance is small and Prisma runs with a pool of one, so a read
 * failing under load is an ordinary event rather than a disaster.
 *
 * Swallowing is still the right call — one failed section should not blank a dashboard somebody is
 * in the middle of reading. What was missing was saying so. `ReadTally` keeps the fallback and
 * records which reads failed, so the response can carry `incomplete` and the screen can say the
 * figures are short instead of presenting them as the answer.
 */

import { Logger } from '@nestjs/common';

export class ReadTally {
  private readonly failedReads: string[] = [];

  constructor(private readonly logger?: Logger, private readonly context = 'read') {}

  /**
   * Awaits a read; on failure records its name and answers with the fallback.
   *
   * `label` is what a reader would call that part of the page ("office visits", "deals"), because
   * it is shown to them — not the table name.
   */
  async of<T>(label: string, read: Promise<T>, fallback: T): Promise<T> {
    try {
      return await read;
    } catch (err) {
      this.record(label, err);
      return fallback;
    }
  }

  /**
   * A `.catch()` handler that records the failure and answers with an empty list.
   *
   * Written for the reads that already had `.catch(() => [])` — swapping the handler is the whole
   * change at the call site, and `never[]` is assignable to any `T[]`, so the hand-written type
   * annotations those catches needed go away with them.
   */
  emptyOn(label: string): (err: unknown) => never[] {
    return (err: unknown) => {
      this.record(label, err);
      return [];
    };
  }

  /** The same, for a read whose fallback was `null`. */
  nullOn(label: string): (err: unknown) => null {
    return (err: unknown) => {
      this.record(label, err);
      return null;
    };
  }

  private record(label: string, err: unknown) {
    this.failedReads.push(label);
    this.logger?.warn(`${this.context}: could not read ${label} — ${String(err).slice(0, 200)}`);
  }

  /** True when at least one read failed, so every figure derived from it is short. */
  get incomplete(): boolean {
    return this.failedReads.length > 0;
  }

  /** The parts that failed, in the order they failed, each named once. */
  get missing(): string[] {
    return [...new Set(this.failedReads)];
  }

  /** The shape a report endpoint adds to its response. */
  get status(): { incomplete: boolean; missing: string[] } {
    return { incomplete: this.incomplete, missing: this.missing };
  }
}
