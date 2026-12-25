/** Run with `bun run test` in this directory. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { devToolbarAgent } from "../devToolbarAgent.ts";

type Handler = (req: unknown, res: unknown, next: () => void) => void;

function middleware(options: Parameters<typeof devToolbarAgent>[0] = {}): Handler {
  return install(options).handler;
}

/** Also returns the `close` listener, the only way to reach the shutdown path. */
function install(options: Parameters<typeof devToolbarAgent>[0] = {}): {
  handler: Handler;
  close: () => void;
} {
  let handler: Handler | undefined;
  let onClose: (() => void) | undefined;
  const plugin = devToolbarAgent(options);
  const configure = plugin.configureServer as (server: unknown) => void;
  configure({
    middlewares: {
      use: (fn: Handler) => {
        handler = fn;
      },
    },
    config: {
      server: { host: undefined },
      logger: { info: () => {}, error: () => {} },
    },
    httpServer: {
      on: (event: string, listener: () => void) => {
        if (event === "close") onClose = listener;
      },
    },
  });
  assert.ok(handler, "the plugin installed no middleware");
  return {
    handler,
    close: () => {
      assert.ok(onClose, "the plugin registered no close listener");
      onClose();
    },
  };
}

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

function request(
  handler: Handler,
  options: { method: string; url: string; body?: string; headers?: Record<string, string> },
): Promise<Answer> {
  const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
  req["method"] = options.method;
  req["url"] = options.url;
  req["headers"] = { host: "localhost:5273", ...options.headers };
  req["destroy"] = () => {};

  return new Promise<Answer>((resolve, reject) => {
    let chunk = "";
    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader: () => {},
      end: (value: string) => {
        res.writableEnded = true;
        chunk = value;
        resolve({ status: res.statusCode, body: JSON.parse(chunk) as Record<string, unknown> });
      },
    };
    handler(req, res, () => {
      reject(new Error(`the middleware passed ${options.url} through to next()`));
    });
    setImmediate(() => {
      if (options.body !== undefined) req.emit("data", Buffer.from(options.body, "utf8"));
      req.emit("end");
    });
  });
}

const checkIn = (body: string) =>
  request(middleware(), { method: "POST", url: "/__dev-toolbar/state", body });

/** These once killed the dev server. */
const MALFORMED: [body: string, status: number][] = [
  ["null", 400],
  ['{"results":{}}', 400],
  ['{"results":[null]}', 200],
  ["[]", 400],
  ["42", 400],
  ['"hi"', 400],
  ["{", 400],
];

for (const [body, status] of MALFORMED) {
  test(`a malformed check-in body is answered, not thrown: ${body}`, async () => {
    const answer = await checkIn(body);
    assert.equal(answer.status, status);
    if (status === 400) assert.equal(answer.body["reason"], "bad-body");
  });
}

test("a valid check-in is accepted and hands out an empty queue", async () => {
  const answer = await checkIn(
    JSON.stringify({ protocolVersion: 2, instanceId: "playground", allowRun: true, results: [] }),
  );
  assert.equal(answer.status, 200);
  assert.equal(answer.body["ok"], true);
  assert.deepEqual(answer.body["pending"], []);
});

test("a result entry that is not an object is skipped, not dereferenced", async () => {
  const answer = await checkIn('{"instanceId":"p","results":[null,7,{"token":"nope"}]}');
  assert.equal(answer.status, 200);
});

test("with no page connected, every route answers rather than hanging", async () => {
  const handler = middleware();
  for (const url of ["/__dev-toolbar/state", "/__dev-toolbar/commands"]) {
    const answer = await request(handler, { method: "GET", url });
    assert.equal(answer.status, 503);
    assert.equal(answer.body["reason"], "no-page-connected");
  }
  const posted = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/flags.set",
    body: "{}",
  });
  assert.equal(posted.status, 503);
  assert.equal(posted.body["reason"], "no-page-connected");
});

test("a malformed command id is answered as JSON, not thrown at connect", async () => {
  // `decodeURIComponent` throws synchronously, so `guard()` never sees it.
  const answer = await request(middleware(), {
    method: "POST",
    url: "/__dev-toolbar/commands/%E0%A4%A",
    body: "",
  });
  assert.equal(answer.status, 400);
  assert.equal(answer.body["reason"], "bad-command-id");
});

test("a non-loopback Host is refused (the DNS-rebinding guard)", async () => {
  const answer = await request(middleware(), {
    method: "GET",
    url: "/__dev-toolbar/state",
    headers: { host: "evil.example:5273" },
  });
  assert.equal(answer.status, 403);
  assert.equal(answer.body["reason"], "non-loopback-host");
});

test("a Host with anything but a port after the loopback name is refused", async () => {
  for (const host of ["[::1]evil.test", "localhost.evil.test", "127.0.0.1:5273x"]) {
    const answer = await request(middleware(), {
      method: "GET",
      url: "/__dev-toolbar/state",
      headers: { host },
    });
    assert.equal(answer.status, 403, host);
    assert.equal(answer.body["reason"], "non-loopback-host", host);
  }
  for (const host of ["[::1]:5273", "[::1]", "LOCALHOST:5273", "127.0.0.1"]) {
    const answer = await request(middleware(), {
      method: "GET",
      url: "/__dev-toolbar/state",
      headers: { host },
    });
    assert.notEqual(answer.body["reason"], "non-loopback-host", host);
  }
});

test("a foreign Origin is refused", async () => {
  const answer = await request(middleware(), {
    method: "GET",
    url: "/__dev-toolbar/state",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(answer.status, 403);
  assert.equal(answer.body["reason"], "cross-origin");
});

test("two reporters in one slot are reported, not blended", async () => {
  const handler = middleware();
  const check = (reporterId: string) =>
    request(handler, {
      method: "POST",
      url: "/__dev-toolbar/state",
      body: JSON.stringify({
        instanceId: "playground",
        reporterId,
        allowRun: true,
        snapshot: { instanceId: "playground", diagnostics: [] },
        results: [],
      }),
    });

  await check("tab-a");
  await check("tab-b");
  const state = await request(handler, { method: "GET", url: "/__dev-toolbar/state" });
  const connection = state.body["connection"] as Record<string, unknown>;
  assert.equal(connection["reporters"], 2);
  assert.equal(connection["ambiguous"], true);
  assert.equal(connection["reporterId"], "tab-b");
});

test("the plugin refuses to install on a non-loopback bind", () => {
  const errors: string[] = [];
  let installed = false;
  const plugin = devToolbarAgent();
  (plugin.configureServer as (server: unknown) => void)({
    middlewares: {
      use: () => {
        installed = true;
      },
    },
    config: { server: { host: true }, logger: { info: () => {}, error: (m: string) => errors.push(m) } },
    httpServer: { on: () => {} },
  });
  assert.equal(installed, false);
  assert.match(errors[0] ?? "", /not installed/);
});

const page = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    protocolVersion: 2,
    instanceId: "playground",
    reporterId: "tab-a",
    allowRun: true,
    snapshot: { instanceId: "playground", diagnostics: [], commands: [] },
    results: [],
    ...extra,
  });

test("a command round-trips: POST, picked up on the next check-in, answered", async () => {
  const handler = middleware();
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });

  // Not awaited: it stays open until a check-in carries its result back.
  const posted = request(handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/flags.set",
    body: JSON.stringify({ key: "beta", value: true }),
  });

  const polled = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page(),
  });
  const pending = polled.body["pending"] as { token: string; id: string; input?: unknown }[];
  assert.equal(pending.length, 1, "the queued command was not handed to the page");
  assert.equal(pending[0]?.id, "flags.set");
  assert.deepEqual(pending[0]?.input, { key: "beta", value: true });
  const token = pending[0]?.token as string;

  const answered = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ results: [{ token, outcome: { ok: true, result: "was false" } }] }),
  });
  assert.equal(answered.status, 200);

  const result = await posted;
  assert.equal(result.status, 200);
  assert.equal(result.body["ok"], true);
  assert.equal(result.body["result"], "was false");
  assert.equal(result.body["command"], "flags.set");
  assert.equal(result.body["ranIn"], "tab-a");
  assert.equal(typeof result.body["waitedMs"], "number");
});

// Short, because this test never answers the token and the default timer would hold the process
// open.
test("a second check-in is not handed a command that was already picked up", async () => {
  const handler = middleware({ timeoutMs: 20 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  void request(handler, { method: "POST", url: "/__dev-toolbar/commands/noop", body: "" });

  const first = await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  assert.equal((first.body["pending"] as unknown[]).length, 1);
  const second = await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  assert.deepEqual(second.body["pending"], [], "the same command was handed out twice");
});

test("a page reporting allowRun: false gets 403, and nothing is queued", async () => {
  const handler = middleware();
  await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ allowRun: false }),
  });

  const posted = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/flags.set",
    body: "{}",
  });
  assert.equal(posted.status, 403);
  assert.equal(posted.body["reason"], "run-not-allowed");

  const polled = await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  assert.deepEqual(polled.body["pending"], []);
});

test("a command nobody answers times out at 504 rather than hanging", async () => {
  const handler = middleware({ timeoutMs: 20 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });

  const posted = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/slow.command",
    body: "",
  });
  assert.equal(posted.status, 504);
  assert.equal(posted.body["reason"], "timeout");
  assert.equal(posted.body["pickedUp"], false);
  assert.equal(posted.body["command"], "slow.command");
  assert.match(String(posted.body["message"]), /No page picked up/);
});

test("the timeout body says when the page did pick the command up", async () => {
  const handler = middleware({ timeoutMs: 40 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const posted = request(handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/slow.command",
    body: "",
  });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const answer = await posted;
  assert.equal(answer.status, 504);
  assert.equal(answer.body["pickedUp"], true);
  assert.match(String(answer.body["message"]), /did not report a result/);
});

/** Queues `ids` with no page check-in between, and hands them to `reporterId` in one batch. */
async function queueAndPickUp(
  handler: Handler,
  ids: string[],
  reporterId = "tab-a",
): Promise<{ answers: Promise<Answer>[]; tokens: string[] }> {
  const answers = ids.map((id) =>
    request(handler, { method: "POST", url: `/__dev-toolbar/commands/${id}`, body: "" }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const polled = await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ reporterId }),
  });
  const tokens = (polled.body["pending"] as { token: string }[]).map((entry) => entry.token);
  return { answers, tokens };
}

const deliver = (handler: Handler, token: string, reporterId = "tab-a") =>
  request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ reporterId, results: [{ token, outcome: { ok: true } }] }),
  });

/** Only `setTimeout`: the request helper's `setImmediate` must keep running. */
const deadlineTest = (name: string, body: (t: TestContext) => Promise<void>) =>
  test(name, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await body(t);
  });

deadlineTest("a batch run in order answers its second command, its deadline renewed by the first result", async (t) => {
  const handler = middleware({ timeoutMs: 100 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const { answers, tokens } = await queueAndPickUp(handler, ["a.slow", "b.slow"]);

  // Each command takes 60 of a 100 ms deadline; run in order, the second ends at 120.
  t.mock.timers.tick(60);
  await deliver(handler, tokens[0] as string);
  t.mock.timers.tick(60);
  await deliver(handler, tokens[1] as string);

  assert.equal((await answers[0])?.status, 200);
  assert.equal((await answers[1])?.status, 200);
});

deadlineTest("a command's deadline restarts when the page picks it up", async (t) => {
  const handler = middleware({ timeoutMs: 100 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const posted = request(handler, { method: "POST", url: "/__dev-toolbar/commands/a.slow", body: "" });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  // 60 ms in the queue, then 60 ms running: 120 since queueing, 60 since pickup.
  t.mock.timers.tick(60);
  const polled = await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const [entry] = polled.body["pending"] as { token: string }[];
  t.mock.timers.tick(60);
  await deliver(handler, entry?.token as string);

  assert.equal((await posted).status, 200);
});

deadlineTest("another page's results do not renew a command a reloaded page abandoned", async (t) => {
  const handler = middleware({ timeoutMs: 100 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const abandoned = await queueAndPickUp(handler, ["a.lost"], "tab-old");
  let answer: Answer | undefined;
  void abandoned.answers[0]?.then((value) => {
    answer = value;
  });
  const fresh = await queueAndPickUp(handler, ["b.ok"], "tab-new");

  t.mock.timers.tick(60);
  await deliver(handler, fresh.tokens[0] as string, "tab-new");
  t.mock.timers.tick(60);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(answer?.status, 504, "the abandoned command is still waiting");
  assert.equal(answer?.body["pickedUp"], true);
});

deadlineTest("a result from a reporter the command was not handed to is ignored", async (t) => {
  const handler = middleware({ timeoutMs: 100 });
  await request(handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const { answers, tokens } = await queueAndPickUp(handler, ["flags.set"], "tab-a");
  const token = tokens[0] as string;
  // Not a guessable sequence number.
  assert.match(token, /^c\d+-[0-9a-f-]{36}$/);

  await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ reporterId: "intruder", results: [{ token, outcome: { ok: true, result: "forged" } }] }),
  });
  await deliver(handler, token, "tab-a");

  const answer = await answers[0];
  assert.equal(answer?.status, 200);
  assert.equal(answer?.body["ranIn"], "tab-a");
  assert.notEqual(answer?.body["result"], "forged");
  t.mock.timers.tick(0);
});

test("a dev server shutting down answers every waiting caller, not none", async () => {
  const server = install({ timeoutMs: 60_000 });
  await request(server.handler, { method: "POST", url: "/__dev-toolbar/state", body: page() });
  const first = request(server.handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/a",
    body: "",
  });
  const second = request(server.handler, {
    method: "POST",
    url: "/__dev-toolbar/commands/b",
    body: "",
  });
  // With a 60 s timeout, only the shutdown path can answer these requests.
  await new Promise((resolve) => setImmediate(resolve));

  server.close();

  for (const answer of await Promise.all([first, second])) {
    assert.equal(answer.status, 503);
    assert.equal(answer.body["reason"], "server-closing");
  }
});

test("a check-in body over the cap is refused, not buffered", async () => {
  // Reject one byte over 4 MiB while reading, so the request cannot buffer without bound.
  const handler = middleware();
  const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
  req["method"] = "POST";
  req["url"] = "/__dev-toolbar/state";
  req["headers"] = { host: "localhost:5273" };
  let destroyed = false;
  req["destroy"] = () => {
    destroyed = true;
  };

  const answer = await new Promise<Answer>((resolve, reject) => {
    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader: () => {},
      end: (value: string) => {
        res.writableEnded = true;
        resolve({ status: res.statusCode, body: JSON.parse(value) as Record<string, unknown> });
      },
    };
    handler(req, res, () => reject(new Error("passed through to next()")));
    setImmediate(() => {
      const chunk = Buffer.alloc(1024 * 1024, 0x61);
      for (let i = 0; i < 5; i += 1) req.emit("data", chunk);
      req.emit("end");
    });
  });

  assert.equal(answer.status, 400);
  assert.equal(answer.body["reason"], "bad-body");
  assert.match(String(answer.body["message"]), /exceeds/);
  assert.equal(destroyed, true, "the request stream was not destroyed");
});

test("a check-in declaring an unknown protocol version is refused", async () => {
  for (const version of [1, 3, 99]) {
    const answer = await checkIn(page({ protocolVersion: version }));
    assert.equal(answer.status, 400, `protocolVersion ${version} was accepted`);
    assert.equal(answer.body["reason"], "protocol-mismatch");
    assert.equal(answer.body["expected"], 2);
    assert.equal(answer.body["received"], version);
    assert.match(String(answer.body["message"]), /devToolbarAgent\.ts/);
  }
});

test("a refused check-in does not become the connected page", async () => {
  const handler = middleware();
  await request(handler, {
    method: "POST",
    url: "/__dev-toolbar/state",
    body: page({ protocolVersion: 1 }),
  });
  const state = await request(handler, { method: "GET", url: "/__dev-toolbar/state" });
  assert.equal(state.status, 503);
  assert.equal(state.body["reason"], "no-page-connected");
});

test("a check-in with no protocolVersion at all is still accepted", async () => {
  const answer = await checkIn('{"instanceId":"playground","allowRun":true,"results":[]}');
  assert.equal(answer.status, 200);
});
