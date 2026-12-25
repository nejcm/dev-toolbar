/**
 * Playground-only Vite middleware that serves the agent bridge's latest snapshot and runs its
 * commands over HTTP. Copy it if you want it: routes, limits and the error table are in
 * docs/ext/agent.md.
 *
 * It runs arbitrary registered toolbar commands on the open page, so treat it as a debugger left
 * attached. Five controls protect it: serve only, a loopback bind, the page's own `allowRun`, a
 * same-origin `Origin`, and a loopback `Host`. Any local process can still check in as "the page":
 * do not install it on a machine other people can run processes on.
 *
 * It holds one slot, so two tabs overwrite each other. Branch on `connection.ambiguous`, not on
 * `reporterId`, which lags by up to a poll.
 */
import type { Plugin, ViteDevServer } from "vite";

export interface DevToolbarAgentOptions {
  /** Route prefix. Default `"/__dev-toolbar"`. */
  base?: string;
  /**
   * How long `POST /commands/:id` waits without progress before answering `504`. The wait restarts
   * at pickup and at each result from the page that took it. Default `10000`.
   */
  timeoutMs?: number;
  /**
   * How long a check-in counts as a live connection. Default `3000`, six times the bridge's poll,
   * so an HMR remount does not read as a disconnect.
   */
  staleMs?: number;
}

/** Mirrors `AgentReportBody` from `@nejcm/dev-toolbar/ext/agent`. */
interface CheckInBody {
  protocolVersion?: number;
  instanceId?: string;
  /** Identifies the page, not the toolbar. */
  reporterId?: string;
  allowRun?: boolean;
  snapshot?: Record<string, unknown>;
  results?: readonly { token?: string; outcome?: RunOutcome }[];
}

interface CheckInResult {
  token?: unknown;
  outcome?: RunOutcome;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type RunOutcome =
  | { ok: true; result?: unknown }
  | { ok: false; reason: string; error?: string; errorName?: string };

interface Waiting {
  token: string;
  id: string;
  input: unknown;
  /** `null` while it is still queued. */
  pickedBy: string | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  expire(): void;
  settle(status: number, body: Record<string, unknown>): void;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** `AGENT_PROTOCOL_VERSION`, restated so this copy builds with only Vite's types. */
const PROTOCOL_VERSION = 2;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0:0:0:0:0:0:0:1"]);

/**
 * Anything after the name other than `:<port>` comes back whole, so `"[::1]evil.test"` is not read
 * as `[::1]`.
 */
function hostname(header: string): string {
  const value = header.trim();
  const end = value.startsWith("[") ? value.indexOf("]") + 1 : value.indexOf(":");
  if (end <= 0) return value;
  return /^(:\d*)?$/.test(value.slice(end)) ? value.slice(0, end) : value;
}

function isLoopbackHost(host: string | boolean | undefined): boolean {
  if (host === undefined || host === false) return true;
  if (host === true) return false;
  return LOOPBACK.has(host.toLowerCase());
}

/** The half of `IncomingMessage` used here: the playground's `tsconfig` carries no Node globals. */
interface BodyStream {
  on(event: "data", cb: (chunk: Uint8Array) => void): unknown;
  on(event: "end", cb: () => void): unknown;
  on(event: "error", cb: (error: unknown) => void): unknown;
  /** Stops an over-cap upload at the socket. */
  destroy?(error?: unknown): unknown;
}

/** Decodes as it goes, because a chunk boundary can fall inside a multi-byte character. */
function readBody(req: BodyStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    let over = false;
    req.on("data", (chunk: Uint8Array) => {
      // Rejecting does not unsubscribe this handler, so without the flag the buffer would keep
      // growing.
      if (over) return;
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        over = true;
        req.destroy?.();
        reject(new Error(`body exceeds ${MAX_BODY_BYTES} bytes`));
        return;
      }
      text += decoder.decode(chunk, { stream: true });
    });
    req.on("end", () => {
      resolve(text + decoder.decode());
    });
    req.on("error", reject);
  });
}

export function devToolbarAgent(options: DevToolbarAgentOptions = {}): Plugin {
  const { base = "/__dev-toolbar", timeoutMs = 10_000, staleMs = 3_000 } = options;

  let snapshot: Record<string, unknown> | null = null;
  let snapshotAt = 0;
  /** A check-in without a snapshot still proves a page is connected. */
  let checkInAt = 0;
  let instanceId: string | null = null;
  let allowRun = false;
  let reporterId: string | null = null;
  /** So a second tab is not silently blended. */
  const reporters = new Map<string, number>();

  const waiting = new Map<string, Waiting>();
  let tokenSeq = 0;

  const ageMs = (at: number): number | null => (at === 0 ? null : Date.now() - at);
  const connected = (): boolean => checkInAt !== 0 && Date.now() - checkInAt <= staleMs;
  /** `timeoutMs` without progress, not since queueing. */
  const arm = (entry: Waiting): void => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(entry.expire, timeoutMs);
  };

  function liveReporters(): number {
    const cutoff = Date.now() - staleMs;
    for (const [id, at] of reporters) if (at < cutoff) reporters.delete(id);
    return reporters.size;
  }

  const connection = () => {
    const live = liveReporters();
    return {
      instanceId,
      allowRun,
      connected: connected(),
      checkedInAt: checkInAt === 0 ? null : new Date(checkInAt).toISOString(),
      reportedAt: snapshotAt === 0 ? null : new Date(snapshotAt).toISOString(),
      ageMs: ageMs(snapshotAt),
      stale: !connected(),
      staleMs,
      reporterId,
      reporters: live,
      /**
       * More than one page is reporting: the snapshot is whichever tab checked in last, and a
       * queued command may run in the other.
       */
      ambiguous: live > 1,
    };
  };

  const noPage = () => ({
    ok: false,
    reason: "no-page-connected" as const,
    message:
      checkInAt === 0
        ? `No page has reported to ${base} yet. Open the app with the agent bridge's ` +
          `\`report\` option pointed at "${base}/state" — this middleware cannot call the page.`
        : `The last check-in was ${String(ageMs(checkInAt))} ms ago, older than staleMs (${staleMs}). ` +
          `The tab is probably closed, reloading, or rebuilding.`,
    connection: connection(),
  });

  function install(server: ViteDevServer): void {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? "/";
      const pathname = url.split("?")[0] ?? "/";
      if (pathname !== base && !pathname.startsWith(`${base}/`)) {
        next();
        return;
      }

      const send = (status: number, body: unknown): void => {
        // The guard below may fire after a handler that answered and then threw.
        if (res.writableEnded || res.headersSent) return;
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.end(`${JSON.stringify(body, null, 2)}\n`);
      };

      /**
       * connect does not await these handlers, so an unhandled rejection would kill the dev server,
       * not fail the request.
       */
      const guard = (work: Promise<void>): void => {
        void work.catch((error: unknown) => {
          send(500, {
            ok: false,
            reason: "middleware-error",
            message: `The dev-toolbar middleware threw while handling this request: ${
              error instanceof Error ? error.message : String(error)
            }`,
          });
        });
      };

      // Control 5. Without it, a name an attacker resolves to 127.0.0.1 would satisfy control 4
      // (DNS rebinding). Vite's own host check runs after this middleware.
      const hostHeader = req.headers.host ?? "";
      if (!isLoopbackHost(hostname(hostHeader))) {
        send(403, {
          ok: false,
          reason: "non-loopback-host",
          message:
            `Refused: Host "${hostHeader}" is not a loopback name. ${base} is reachable ` +
            `over localhost only — this is the DNS-rebinding guard, not a convenience.`,
        });
        return;
      }

      // Control 4: another origin must not drive the toolbar.
      const origin = req.headers.origin;
      if (typeof origin === "string" && origin !== "") {
        const host = req.headers.host ?? "";
        const own = new Set([`http://${host}`, `https://${host}`]);
        if (!own.has(origin)) {
          send(403, {
            ok: false,
            reason: "cross-origin",
            message: `Refused: Origin "${origin}" is not this dev server. ${base} is a local debugging surface.`,
          });
          return;
        }
      }

      const method = req.method ?? "GET";

      if (pathname === `${base}/state` && method === "GET") {
        if (snapshot === null) {
          send(503, noPage());
          return;
        }
        // `connection` and `extensions` last, so a snapshot key can't replace them.
        send(200, { ...snapshot, connection: connection(), extensions: byExtension(snapshot) });
        return;
      }

      if (pathname === `${base}/commands` && method === "GET") {
        if (snapshot === null) {
          send(503, noPage());
          return;
        }
        send(200, {
          instanceId: snapshot["instanceId"] ?? null,
          allowRun,
          connection: connection(),
          commands: snapshot["commands"] ?? [],
        });
        return;
      }

      if (pathname === `${base}/state` && method === "POST") {
        guard(handleCheckIn(req, send));
        return;
      }

      if (pathname.startsWith(`${base}/commands/`) && method === "POST") {
        // Throws synchronously on a malformed percent sequence, outside `guard()`.
        let id: string;
        try {
          id = decodeURIComponent(pathname.slice(`${base}/commands/`.length));
        } catch {
          send(400, {
            ok: false,
            reason: "bad-command-id",
            message: `The command id in the path is not valid percent-encoding: ${pathname.slice(
              `${base}/commands/`.length,
            )}`,
          });
          return;
        }
        guard(handleRun(id, req, send));
        return;
      }

      send(404, {
        ok: false,
        reason: "unknown-route",
        message: `No such route: ${method} ${pathname}`,
        routes: [
          `GET ${base}/state`,
          `GET ${base}/commands`,
          `POST ${base}/commands/:id`,
          `POST ${base}/state (the page checks in here)`,
        ],
      });
    });

    // A caller still waiting is answered, never dropped.
    server.httpServer?.on("close", () => {
      for (const entry of [...waiting.values()]) {
        clearTimeout(entry.timer);
        waiting.delete(entry.token);
        entry.settle(503, {
          ok: false,
          reason: "server-closing",
          message: "The dev server shut down before the page answered.",
        });
      }
    });
  }

  function byExtension(current: Record<string, unknown>): Record<string, unknown> {
    const roster = Array.isArray(current["diagnostics"]) ? current["diagnostics"] : [];
    const out: Record<string, unknown> = {};
    for (const entry of roster as { id?: string; status?: string; data?: unknown }[]) {
      if (typeof entry.id !== "string") continue;
      // `null` covers both "declared no diagnostics()" and "threw". Which of
      // the two it was is in the `diagnostics` roster, unabridged.
      out[entry.id] = entry.status === "ok" ? (entry.data ?? null) : null;
    }
    return out;
  }

  type Send = (status: number, body: unknown) => void;

  async function handleCheckIn(req: BodyStream, send: Send): Promise<void> {
    let parsed: unknown;
    try {
      const raw = await readBody(req);
      parsed = raw === "" ? {} : JSON.parse(raw);
    } catch (error) {
      send(400, {
        ok: false,
        reason: "bad-body",
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    // Check every field before dereferencing it: `JSON.parse` returns whatever was sent, `null`
    // included.
    if (!isPlainObject(parsed)) {
      send(400, {
        ok: false,
        reason: "bad-body",
        message: "A check-in body must be a JSON object.",
      });
      return;
    }
    const body = parsed as CheckInBody;

    // An absent version is accepted: it predates the field, and every field is checked anyway.
    if (body.protocolVersion !== undefined && body.protocolVersion !== PROTOCOL_VERSION) {
      send(400, {
        ok: false,
        reason: "protocol-mismatch",
        message:
          `This route speaks agent protocol ${PROTOCOL_VERSION}; the page reported ` +
          `${JSON.stringify(body.protocolVersion)}. Update whichever of the two is older — ` +
          `the app's @nejcm/dev-toolbar, or this copy of devToolbarAgent.ts.`,
        expected: PROTOCOL_VERSION,
        received: body.protocolVersion,
      });
      return;
    }

    if (body.results !== undefined && !Array.isArray(body.results)) {
      send(400, {
        ok: false,
        reason: "bad-body",
        message: "`results` must be an array of { token, outcome } objects.",
      });
      return;
    }

    checkInAt = Date.now();
    if (typeof body.instanceId === "string") instanceId = body.instanceId;
    allowRun = body.allowRun === true;
    // A page with no id still works, but can't be told apart from another one.
    const from = typeof body.reporterId === "string" ? body.reporterId : "anonymous";
    reporters.set(from, checkInAt);
    if (isPlainObject(body.snapshot)) {
      snapshot = body.snapshot;
      snapshotAt = checkInAt;
      reporterId = typeof body.reporterId === "string" ? body.reporterId : null;
    }

    let settled = false;
    for (const result of (body.results ?? []) as readonly CheckInResult[]) {
      if (!isPlainObject(result)) continue;
      const token = result.token;
      const entry = typeof token === "string" ? waiting.get(token) : undefined;
      // Another client must not settle a page's command with its own outcome.
      if (entry === undefined || entry.pickedBy !== from) continue;
      clearTimeout(entry.timer);
      waiting.delete(entry.token);
      entry.settle(statusFor(result.outcome), {
        ...(isPlainObject(result.outcome) ? result.outcome : { ok: false, reason: "no-outcome" }),
        command: entry.id,
        ranIn: from,
      });
      settled = true;
    }
    // A page runs its batch in order, so a result is progress for the commands behind it.
    if (settled) for (const entry of waiting.values()) if (entry.pickedBy === from) arm(entry);

    const pending: { token: string; id: string; input?: unknown }[] = [];
    for (const entry of waiting.values()) {
      if (entry.pickedBy !== null) continue;
      entry.pickedBy = from;
      arm(entry);
      pending.push(
        entry.input === undefined
          ? { token: entry.token, id: entry.id }
          : { token: entry.token, id: entry.id, input: entry.input },
      );
    }
    send(200, { ok: true, pending });
  }

  /** So `curl -f` agrees with the body. */
  function statusFor(outcome: unknown): number {
    if (!isPlainObject(outcome)) return 502;
    if (outcome.ok === true) return 200;
    switch (outcome["reason"]) {
      case "unknown-command":
        return 404;
      case "run-not-allowed":
        return 403;
      case "torn-down":
        return 409;
      case "threw":
        return 422;
      default:
        return 502;
    }
  }

  async function handleRun(id: string, req: BodyStream, send: Send): Promise<void> {
    if (id === "") {
      send(404, { ok: false, reason: "unknown-route", message: "No command id in the path." });
      return;
    }

    let input: unknown;
    try {
      const raw = await readBody(req);
      // An empty body means "no input", unlike `{}`, which a command with a schema would refuse.
      input = raw.trim() === "" ? undefined : JSON.parse(raw);
    } catch (error) {
      send(400, {
        ok: false,
        reason: "bad-body",
        message: `The request body must be JSON (the command's input) or empty: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      return;
    }

    if (!connected()) {
      send(503, noPage());
      return;
    }
    // Control 3. The page would refuse too; refusing here avoids the wait and names the option.
    if (!allowRun) {
      send(403, {
        ok: false,
        reason: "run-not-allowed",
        message:
          `The connected page's bridge was built with allowRun: false, so it carries no ` +
          `runCommand. Pass \`agentBridge({ allowRun: true })\` to enable this route.`,
        connection: connection(),
      });
      return;
    }

    tokenSeq += 1;
    // Unguessable, so holding a token proves it was handed out to you.
    const token = `c${String(tokenSeq)}-${globalThis.crypto.randomUUID()}`;
    const startedAt = Date.now();

    const entry: Waiting = {
      token,
      id,
      input,
      pickedBy: null,
      timer: undefined,
      expire: () => {
        waiting.delete(token);
        send(504, {
          ok: false,
          reason: "timeout",
          message: entry.pickedBy !== null
            ? `The page picked up "${id}" but did not report a result within ${timeoutMs} ms.`
            : `No page picked up "${id}" within ${timeoutMs} ms. The bridge polls this route; ` +
              `is the tab open and the reporter running?`,
          pickedUp: entry.pickedBy !== null,
          waitedMs: Date.now() - startedAt,
          command: id,
          connection: connection(),
        });
      },
      settle: (status, body) => send(status, { ...body, waitedMs: Date.now() - startedAt }),
    };
    arm(entry);
    waiting.set(token, entry);
  }

  return {
    name: "dev-toolbar-agent",
    // Control 1: there is no build hook to strip.
    apply: "serve",
    configureServer(server) {
      // Control 2. The resolved config, so `--host` on the command line is caught too.
      const host = server.config.server.host;
      if (!isLoopbackHost(host)) {
        server.config.logger.error(
          `[dev-toolbar-agent] not installed: the dev server is bound to ${JSON.stringify(host)}, ` +
            `not loopback. These routes run arbitrary toolbar commands on the open page and are ` +
            `localhost-only by design.`,
        );
        return;
      }
      install(server);
      server.config.logger.info(
        `  ➜  dev-toolbar:  ${base}/state, ${base}/commands (localhost only)`,
      );
    },
  };
}
