/**
 * Pushes the bridge's redacted snapshot to an off-page endpoint. The page polls because the server
 * has no channel back.
 */
import {
  createThrottledStore,
  describeError,
  describeErrorUnmasked,
  formatError,
} from "../../runtime";
import { AGENT_MARKER, AGENT_PROTOCOL_VERSION } from "./types";
import type { AgentHandle, AgentRunResult, AgentSnapshot } from "./types";

/** A command result that will not serialise, as a `"threw"` outcome. `detail` must be masked. */
export const unserialisableResult = (detail: string): AgentRunResult => ({
  ok: false,
  reason: "threw",
  error: `the result could not be serialised — ${detail}`,
});

/**
 * What the page sends on each check-in. `snapshot` is absent when the state did not change, so the
 * server must keep the last one.
 */
export interface AgentReportBody {
  /** `AGENT_PROTOCOL_VERSION`, so a receiver can refuse a shape it does not know. */
  protocolVersion: number;
  instanceId: string;
  /** Identifies the page. Two tabs of one app share an `instanceId` but not a `reporterId`. */
  reporterId: string;
  /** Whether this bridge can run a command at all. The receiver refuses `POST`s when false. */
  allowRun: boolean;
  /** Present only when the coalesced snapshot changed since the last check-in. */
  snapshot?: AgentSnapshot;
  /** Outcomes for commands a previous response handed out. Usually empty. */
  results: readonly AgentCommandResult[];
}

export interface AgentPendingCommand {
  /** Opaque; echoed back in the result so the server can match it to a waiting request. */
  token: string;
  id: string;
  input?: unknown;
}

/** `AgentRunResult`, or a refusal when the handle has no `runCommand`. */
export type AgentReportRunOutcome = AgentRunResult | { ok: false; reason: "run-not-allowed" };

export interface AgentCommandResult {
  token: string;
  outcome: AgentReportRunOutcome;
}

/** An empty `{}` is a valid reply. */
export interface AgentReportResponse {
  pending?: readonly AgentPendingCommand[];
}

export interface AgentReportOptions {
  /**
   * Where to POST. Use a same-origin dev-server path: the snapshot is redacted, but it is still
   * your application's state.
   */
  url: string;
  /**
   * Minimum milliseconds between *snapshot* POSTs — the coalescing interval
   * handed to `createThrottledStore`. Default `1000`.
   */
  intervalMs?: number;
  /**
   * How often the page checks in. Default `500`. This is the pickup latency for a queued command.
   */
  pollMs?: number;
  /** Abandons a check-in the server has not answered after this many milliseconds. Default `5000`. */
  timeoutMs?: number;
  /** Injectable for tests and for a host that would rather not use `globalThis.fetch`. */
  fetch?: typeof globalThis.fetch;
  /** One-shot timer for coalescing, returning its own cancel. Injectable for tests. */
  schedule?: (callback: () => void, delayMs: number) => () => void;
  /** Repeating timer for the check-in loop, returning its own cancel. */
  pollSchedule?: (callback: () => void, everyMs: number) => () => void;
  /**
   * Clock for coalescing and the staleness check. When omitted the two use different bases, which
   * is safe only because they are never compared.
   */
  now?: () => number;
  /**
   * This page's id in every check-in. Defaults to a random one; set it only to make a test
   * deterministic.
   */
  reporterId?: string;
}

export interface AgentReporter {
  /** One check-in: sample, coalesce, POST, then run what came back. */
  tick(): Promise<void>;
  /** Stops posting. Idempotent. */
  stop(): void;
  /** Check-ins that reached the server. The coalescing assertion in the tests. */
  readonly posts: number;
  /** Snapshot POSTs — check-ins that actually carried one. */
  readonly snapshotPosts: number;
}

const warn = (message: string): void => {
  console.warn(`${AGENT_MARKER} ${message}`);
};

const defaultPollSchedule = (callback: () => void, everyMs: number): (() => void) => {
  const handle = setInterval(callback, everyMs);
  return () => clearInterval(handle);
};

function newReporterId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const isPendingCommand = (value: unknown): value is AgentPendingCommand =>
  value !== null &&
  typeof value === "object" &&
  typeof (value as { token?: unknown }).token === "string" &&
  typeof (value as { id?: unknown }).id === "string";

const pendingOf = (response: AgentReportResponse): readonly AgentPendingCommand[] =>
  Array.isArray(response.pending) ? response.pending.filter(isPendingCommand) : [];

interface Sample {
  json: string;
  snapshot: AgentSnapshot;
}

/** Builds a reporter without starting a timer; `startAgentReporter` does that. */
export function createAgentReporter(
  handle: AgentHandle,
  options: AgentReportOptions,
): AgentReporter {
  const { url, intervalMs = 1000, timeoutMs = 5000, now } = options;
  const reporterId = options.reporterId ?? newReporterId();
  const post = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);

  let stopped = false;
  let posts = 0;
  let snapshotPosts = 0;
  let failures = 0;
  let warnedSnapshotSerialisation = false;
  /** Bounds how stale a `GET` can be. */
  let sentAt = Number.NEGATIVE_INFINITY;
  /** `null` when nothing changed. */
  let unsent: AgentSnapshot | null = null;
  /** A failed POST must not lose a caller's answer. */
  let outbox: AgentCommandResult[] = [];

  const store = createThrottledStore<Sample | null>(null, {
    intervalMs,
    ...(now === undefined ? {} : { now }),
    ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
    // Compared by serialisation, so an idle page posts nothing.
    equals: (a, b) => a?.json === b?.json,
  });
  store.subscribe(() => {
    unsent = store.getSnapshot()?.snapshot ?? null;
  });

  const sample = (snapshot: AgentSnapshot): Sample | null => {
    try {
      return { json: JSON.stringify(snapshot), snapshot };
    } catch (error) {
      if (!warnedSnapshotSerialisation) {
        warnedSnapshotSerialisation = true;
        warn(
          `could not serialise a snapshot (${describeError(error).message}). ` +
            `This snapshot was skipped. Further failures are silent.`,
        );
      }
      return null;
    }
  };

  const serialiseOutcome = (result: AgentCommandResult): AgentCommandResult => {
    try {
      JSON.stringify(result.outcome);
      return result;
    } catch (error) {
      return {
        token: result.token,
        outcome: unserialisableResult(formatError(error)),
      };
    }
  };

  const send = async (body: AgentReportBody): Promise<AgentReportResponse | null> => {
    if (post === undefined) return null;
    const json = JSON.stringify(body);
    try {
      const response = await post(url, {
        method: "POST",
        // `application/json` is not CORS-simple, so a cross-origin page cannot
        // forge this check-in without a preflight the receiver does not answer.
        headers: { "content-type": "application/json" },
        body: json,
        credentials: "omit",
        cache: "no-store",
        // A hung request would hold the in-flight slot forever.
        signal: AbortSignal.timeout(timeoutMs),
      });
      failures = 0;
      posts += 1;
      if (body.snapshot !== undefined) snapshotPosts += 1;
      if (!response.ok) return null;
      const parsed: unknown = await response.json();
      return parsed !== null && typeof parsed === "object" ? (parsed as AgentReportResponse) : null;
    } catch (error) {
      // Reported once, not on every poll. Unmasked on purpose (docs/architecture.md §10).
      failures += 1;
      if (failures === 1) {
        warn(
          `could not reach the reporter endpoint "${url}" (${
            describeErrorUnmasked(error).message
          }). Is the dev-server middleware installed? Further failures are silent.`,
        );
      }
      return null;
    }
  };

  const run = async (command: AgentPendingCommand): Promise<AgentCommandResult> => {
    if (handle.runCommand === undefined) {
      return serialiseOutcome({
        token: command.token,
        outcome: { ok: false, reason: "run-not-allowed" },
      });
    }
    return serialiseOutcome({
      token: command.token,
      outcome: await handle.runCommand(command.id, command.input),
    });
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;

    let current: AgentSnapshot;
    try {
      current = handle.read();
    } catch {
      // The toolbar unmounted, so the handle has no state to report.
      stop();
      return;
    }
    const currentSample = sample(current);
    if (currentSample !== null) store.set(currentSample);

    // The store timer and the poll can drift. Flush only when nothing is queued and the last send
    // is an interval old.
    const clock = options.now ?? Date.now;
    if (unsent === null && clock() - sentAt >= intervalMs) store.flush();

    const snapshot = unsent;
    unsent = null;
    const results = outbox;
    outbox = [];

    const body: AgentReportBody = {
      protocolVersion: AGENT_PROTOCOL_VERSION,
      instanceId: handle.instanceId,
      reporterId,
      allowRun: handle.allowRun,
      ...(snapshot === null ? {} : { snapshot }),
      results,
    };
    const response = await send(body);
    if (snapshot !== null && response !== null) sentAt = clock();
    if (response === null) {
      // Keep a newer `unsent` that arrived while the request was in flight.
      if (unsent === null && snapshot !== null) unsent = snapshot;
      outbox = [...results, ...outbox];
      return;
    }
    // The server hands out commands on every response, follow-ups included.
    const queue = [...pendingOf(response)];
    while (!stopped && queue.length > 0) {
      // In order, one at a time, so a slower earlier write cannot overtake a later one.
      const command = queue.shift() as AgentPendingCommand;
      const outcomes = [...outbox, await run(command)];
      outbox = [];

      // Sent with the outcome, or a `GET /state` right after a command would return the state
      // before it.
      let after: AgentSnapshot | undefined;
      let fresh: AgentSnapshot | undefined;
      try {
        fresh = handle.read();
      } catch {
        // The toolbar unmounted meanwhile; still return the outcome.
      }
      if (fresh !== undefined) {
        const freshSample = sample(fresh);
        if (freshSample !== null) {
          store.set(freshSample);
          after = fresh;
          unsent = null;
        }
      }

      // At once: the HTTP caller is waiting on a deadline.
      const followUp = await send({
        protocolVersion: AGENT_PROTOCOL_VERSION,
        instanceId: handle.instanceId,
        reporterId,
        allowRun: handle.allowRun,
        ...(after === undefined ? {} : { snapshot: after }),
        results: outcomes,
      });
      if (followUp === null) {
        // The store already holds `after`, so only `unsent` can still deliver it.
        if (unsent === null && after !== undefined) unsent = after;
        outbox = [...outcomes, ...outbox];
        continue;
      }
      if (after !== undefined) sentAt = clock();
      queue.push(...pendingOf(followUp));
    }
  };

  function stop(): void {
    if (stopped) return;
    stopped = true;
    store.destroy();
  }

  return {
    tick,
    stop,
    get posts() {
      return posts;
    },
    get snapshotPosts() {
      return snapshotPosts;
    },
  };
}

/**
 * Starts a reporter and returns its teardown. Overlapping ticks are dropped, so a slow round trip
 * cannot build a backlog.
 */
export function startAgentReporter(handle: AgentHandle, options: AgentReportOptions): () => void {
  const { pollMs = 500 } = options;
  const schedule = options.pollSchedule ?? defaultPollSchedule;
  const reporter = createAgentReporter(handle, options);

  let inFlight = false;
  const pump = (): void => {
    if (inFlight) return;
    inFlight = true;
    void reporter
      .tick()
      .catch((error: unknown) => warn(`a check-in failed (${describeError(error).message}).`))
      .finally(() => {
        inFlight = false;
      });
  };

  // Deferred: `start(api)` runs while core is still committing, so a check-in now would report
  // `shell.mounted: false`.
  const first = setTimeout(pump, 0);
  const cancel = schedule(pump, pollMs);

  return () => {
    clearTimeout(first);
    cancel();
    reporter.stop();
  };
}
