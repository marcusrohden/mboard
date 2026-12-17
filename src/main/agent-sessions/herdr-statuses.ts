import type { HerdrAgentStatus } from '../../domain';

/** How `HerdrStatusReader` reads Herdr and keeps time. Timings are in milliseconds. */
export interface HerdrStatusReaderOptions {
  /** What Herdr says each session it runs is doing, by Claude Code session id; rejects when Herdr can't be asked. */
  read(): Promise<ReadonlyMap<string, HerdrAgentStatus>>;
  /** A clock that always runs. */
  elapsed(): number;
  /** How long to leave Herdr alone after it couldn't be asked. */
  retryMs?: number;
  /** How long the last answer stands in while Herdr can't be asked, so one slow answer doesn't flip every stage. */
  keepMs?: number;
}

const DEFAULTS = { retryMs: 10_000, keepMs: 3_000 };
const NONE: ReadonlyMap<string, HerdrAgentStatus> = new Map();

/**
 * What Herdr says the agents it runs are doing, for the Agents view's polls (ADR 0070). Herdr is asked at most once a
 * poll, and after a failure not again for a while, so a Herdr that isn't running or isn't installed costs little.
 * Meanwhile the last answer stands in for a moment; after that none, and every session goes by Claude Code's status.
 */
export class HerdrStatusReader {
  readonly #options: Required<HerdrStatusReaderOptions>;
  #last: { statuses: ReadonlyMap<string, HerdrAgentStatus>; at: number } | null = null;
  #retryAt = Number.NEGATIVE_INFINITY;

  constructor(options: HerdrStatusReaderOptions) {
    this.#options = { ...DEFAULTS, ...options };
  }

  /** What Herdr says now, the last answer while it can't say, or none. Never rejects. */
  async statuses(): Promise<ReadonlyMap<string, HerdrAgentStatus>> {
    const now = this.#options.elapsed();
    if (now < this.#retryAt) return this.#lastWithin(now);
    try {
      const statuses = await this.#options.read();
      this.#last = { statuses, at: this.#options.elapsed() };
      return statuses;
    } catch {
      this.#retryAt = this.#options.elapsed() + this.#options.retryMs;
      return this.#lastWithin(now);
    }
  }

  #lastWithin(now: number): ReadonlyMap<string, HerdrAgentStatus> {
    const last = this.#last;
    return last !== null && now - last.at <= this.#options.keepMs ? last.statuses : NONE;
  }
}
