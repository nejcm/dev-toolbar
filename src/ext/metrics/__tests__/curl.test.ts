/** `formatCurl()` turns a retained request into text a developer pastes into a shell. */
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { REDACTED } from "@nejcm/dev-toolbar/runtime";
import { formatCurl } from "../curl";

const execFileAsync = promisify(execFile);

const entry = (url: string, method = "GET") => ({ method, url });

describe("formatCurl", () => {
  it("omits -X for a GET and quotes everything it emits", () => {
    expect(formatCurl(entry("https://api.test/v1/me"))).toBe(
      "curl --globoff 'https://api.test/v1/me'",
    );
    expect(formatCurl(entry("https://api.test/v1/me", "post"))).toBe(
      "curl --globoff -X 'POST' 'https://api.test/v1/me'",
    );
  });

  it("resolves a relative URL against the page, so the line actually runs", () => {
    expect(formatCurl(entry("/api/orders?page=2"))).toBe(
      "curl --globoff 'http://localhost:3000/api/orders?page=2'",
    );
    expect(formatCurl(entry("/api/orders?page=2"), { absolute: false })).toBe(
      "curl --globoff '/api/orders?page=2'",
    );
  });

  it("masks userinfo and credential-shaped parameters even on a URL that never met the collector", () => {
    /**
     * Redacted here, not merely inherited: the function is exported, so a caller may not have
     * redacted first.
     */
    const line = formatCurl(entry("https://alice:s3cret@api.test/v1?access_token=abc&page=2"));
    expect(line).not.toContain("s3cret");
    expect(line).not.toContain("abc");
    expect(line).toContain("page=2");
    expect(line).toContain(REDACTED);
  });

  it("masks a JWT under a parameter name that is not on the key list", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.dBjftJeZ4CVPmB92K";
    expect(formatCurl(entry(`https://idp.test/cb?assertion=${jwt}`))).toBe(
      `curl --globoff 'https://idp.test/cb?assertion=${REDACTED}'`,
    );
  });

  it("honours the collector's own extra redaction keys", () => {
    const line = formatCurl(entry("https://api.test/v1?tenant=acme"), {
      redact: { extraKeys: ["tenant"] },
    });
    expect(line).toBe(`curl --globoff 'https://api.test/v1?tenant=${REDACTED}'`);
  });

  it("escapes a single quote rather than ending the shell string on it", () => {
    // Unparseable, so no URL parser normalises it and the raw quote reaches the escaping.
    const line = formatCurl(entry("htt p://api.test/'; rm -rf ~ #", "GET"), { absolute: false });
    expect(line).toBe(`curl --globoff 'htt%20p://api.test/'\\'';%20rm%20-rf%20~%20#'`);
    // Every `'` either delimits the argument or is part of the `'\\''` escape.
    expect(line.split(`'\\''`).join("").split("'")).toHaveLength(3);
  });

  it("normalises whitespace and control characters the way the browser does", () => {
    expect(formatCurl(entry("https://api.test/v1?q=a b"))).toBe(
      "curl --globoff 'https://api.test/v1?q=a%20b'",
    );
    // `URL` drops tab, CR and LF, as the browser does, and percent-encodes the other controls.
    expect(formatCurl(entry("https://api.test/v1?q=a\tb\nc\v\fd\x7f"))).toBe(
      "curl --globoff 'https://api.test/v1?q=abc%0B%0Cd%7F'",
    );
    // Branches no parser reaches are encoded character by character.
    expect(formatCurl(entry("not a url"), { absolute: false })).toBe(
      "curl --globoff 'not%20a%20url'",
    );
    expect(formatCurl(entry("https://api.test/v1?q=a\tb"), { absolute: false })).toBe(
      "curl --globoff 'https://api.test/v1?q=a%09b'",
    );
  });

  it("normalises the shapes a browser forgives and curl rejects", () => {
    // `fetch()` accepts each of these and curl rejects it. Escaping in place can't fix them: the
    // character is in the wrong position.
    for (const recorded of [
      " http://127.0.0.1:1/v1", // leading space
      "http://127.0.0.1:\t1/v1", // tab in the port
      "http://127.0.0.1:1\\v1", // backslash for the path separator
      "http://127.0.0\t.1:1/v1", // tab in the host
      "htt\tp://127.0.0.1:1/v1", // tab in the scheme
    ]) {
      expect(formatCurl(entry(recorded))).toBe("curl --globoff 'http://127.0.0.1:1/v1'");
    }
  });

  it("encodes around the mask rather than through it", () => {
    // Encoding runs after redaction and only widens escapes, so an existing mask stays readable.
    const line = formatCurl(
      entry(`https://${REDACTED}:${REDACTED}@api.test/v1?q=a b&access_token=s3cret`),
    );
    expect(line).toContain(`https://${REDACTED}:${REDACTED}@api.test`);
    // `redactUrl` re-serialises a query it masks, which spells the space `+`.
    expect(line).toContain("q=a+b");
    expect(line).toContain(`access_token=${REDACTED}`);
    expect(line).not.toContain("s3cret");
  });

  it("quotes an app-supplied method too — `fetch` accepts far more than the verbs", () => {
    expect(formatCurl(entry("/x", "GET'; rm -rf ~"), { absolute: false })).toBe(
      `curl --globoff -X 'GET'\\''; RM -RF ~' '/x'`,
    );
  });

  it("leaves a URL alone when there is no page to resolve it against", () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, "location");
    Object.defineProperty(globalThis, "location", { value: undefined, configurable: true });
    try {
      expect(formatCurl(entry("/api/orders"))).toBe("curl --globoff '/api/orders'");
      // Without a base there is no parser, so this branch is all that stands between the raw space
      // and curl's rejection.
      expect(formatCurl(entry("/api/orders?q=a b"))).toBe("curl --globoff '/api/orders?q=a%20b'");
    } finally {
      if (saved) Object.defineProperty(globalThis, "location", saved);
    }
  });

  it("encodes a URL neither parser will take, rather than emitting it raw", () => {
    // An overflowing port throws with and without a base, so the recorded string reaches the
    // encoder unparsed.
    expect(new URL("http://localhost:3000/").href).toBeTruthy(); // a base exists here
    expect(formatCurl(entry("http://ab:99999999/p q"))).toBe(
      "curl --globoff 'http://ab:99999999/p%20q'",
    );
  });

  it("writes the mask after the parser, so it survives normalisation literally", () => {
    // `new URL()` percent-encodes `[redacted]` in userinfo, so normalising first lets `redactUrl()`
    // write the literal mask last.
    const masked = `https://${REDACTED}:${REDACTED}@api.test/v1`;
    expect(formatCurl(entry(masked))).toBe(`curl --globoff '${masked}'`);
    expect(formatCurl(entry(masked))).not.toContain("%5B");
  });

  it("masks every category it masked before, on the normalised URL", () => {
    // One case per thing `redactUrl()` masks, now that it sees a normalised string.
    const userinfo = formatCurl(entry("https://alice:s3cret@api.test/v1"));
    expect(userinfo).toBe(`curl --globoff 'https://${REDACTED}:${REDACTED}@api.test/v1'`);

    const query = formatCurl(entry("https://api.test/v1?access_token=s3cret&page=2"));
    expect(query).toBe(`curl --globoff 'https://api.test/v1?access_token=${REDACTED}&page=2'`);

    const extra = formatCurl(entry("https://api.test/v1?tenant=acme"), {
      redact: { extraKeys: ["tenant"] },
    });
    expect(extra).toBe(`curl --globoff 'https://api.test/v1?tenant=${REDACTED}'`);

    const fragment = formatCurl(entry("https://api.test/v1#id_token=s3cret&view=1"));
    expect(fragment).toBe(`curl --globoff 'https://api.test/v1#id_token=${REDACTED}&view=1'`);

    const awkward = formatCurl(entry(" https://alice:s3cret@api.test:443\\v1?api_key=k\t#otp=9"));
    expect(awkward).toContain(`https://${REDACTED}:${REDACTED}@api.test/v1`);
    expect(awkward).toContain(`api_key=${REDACTED}`);
    expect(awkward).toContain(`otp=${REDACTED}`);
    expect(awkward).not.toContain("s3cret");
    expect(awkward).not.toContain("alice");
  });
});

// Runs the line against a port nothing listens on: exit 7 means curl accepted the URL, exit 3 means
// it rejected it.
const curlAvailable = spawnSync("curl", ["--version"]).status === 0;

describe.skipIf(!curlAvailable)("the line, handed to curl itself", () => {
  const CONNECT_REFUSED = 7;
  const MALFORMED_URL = 3;

  const PROBE = "--silent --show-error --max-time 5 --output /dev/null";

  const run = (line: string) => spawnSync("sh", ["-c", `${line} ${PROBE}`], { encoding: "utf8" });

  // Every line costs a process, so the sweeps run theirs at once.
  const runAll = <T extends { line: string }>(cases: T[]) =>
    Promise.all(
      cases.map((probe) =>
        execFileAsync("sh", ["-c", `${probe.line} ${PROBE}`], { encoding: "utf8" })
          .then(({ stderr }) => ({ ...probe, status: 0, stderr }))
          .catch((error: { code?: number; stderr?: string }) => ({
            ...probe,
            status: error.code,
            stderr: error.stderr ?? "",
          })),
      ),
    );

  it("parses a redacted URL, which is the line this feature exists to produce", () => {
    const line = formatCurl(entry("http://127.0.0.1:1/v1?access_token=s3cret"));
    expect(line).toContain(REDACTED);
    const { status, stderr } = run(line);
    expect(stderr).not.toContain("bad range");
    expect(status).toBe(CONNECT_REFUSED);
  });

  it("would fail without --globoff, so the check above is not vacuous", () => {
    const line = formatCurl(entry("http://127.0.0.1:1/v1?access_token=s3cret"));
    const { status, stderr } = run(line.replace("--globoff ", ""));
    expect(stderr).toContain("bad range");
    expect(status).toBe(MALFORMED_URL);
  });

  it("parses brackets and braces the app itself put in the URL", () => {
    const { status } = run(formatCurl(entry("http://127.0.0.1:1/items[1]?tags={a,b}")));
    expect(status).toBe(CONNECT_REFUSED);
  });

  it("parses a quoted method and a quote-carrying query without breaking the line apart", () => {
    const { status } = run(formatCurl(entry("http://127.0.0.1:1/v1?q=%27+whoami+%27", "POST")));
    expect(status).toBe(CONNECT_REFUSED);
  });

  it("parses a URL the app left a raw space in", () => {
    // `fetch("…?q=a b")` is legal, and the collector retains the string as passed.
    const { status, stderr } = run(formatCurl(entry("http://127.0.0.1:1/v1?q=a b")));
    expect(stderr).not.toContain("URL rejected");
    expect(status).toBe(CONNECT_REFUSED);
  });

  it("parses a URL carrying a raw tab and newline", () => {
    const { status, stderr } = run(formatCurl(entry("http://127.0.0.1:1/v1?a=1\tb\n=2")));
    expect(stderr).not.toContain("URL rejected");
    expect(status).toBe(CONNECT_REFUSED);
  });

  it("would fail unencoded, so the two checks above are not vacuous", () => {
    for (const raw of ["http://127.0.0.1:1/v1?q=a b", "http://127.0.0.1:1/v1?a=1\tb\n=2"]) {
      const { status, stderr } = run(`curl --globoff '${raw}'`);
      expect(stderr).toContain("URL rejected");
      expect(status).toBe(MALFORMED_URL);
    }
  });

  /**
   * Why the URL is parsed before it is redacted: the character is wrong for its position, not
   * everywhere.
   */
  const forgivenByTheBrowser = [
    ["a leading space", " http://127.0.0.1:1/v1", "curl --globoff '%20http://127.0.0.1:1/v1'"],
    ["a tab in the port", "http://127.0.0.1:\t1/v1", "curl --globoff 'http://127.0.0.1:%091/v1'"],
    [
      "a backslash path separator",
      "http://127.0.0.1:1\\v1",
      "curl --globoff 'http://127.0.0.1:1\\v1'",
    ],
    [
      "a tab in the hostname",
      "http://127.0.0\t.1:1/v1",
      "curl --globoff 'http://127.0.0%09.1:1/v1'",
    ],
  ] as const;

  it.each(forgivenByTheBrowser)("parses a URL with %s", (_name, recorded, _before) => {
    const line = formatCurl(entry(recorded));
    expect(line).toBe("curl --globoff 'http://127.0.0.1:1/v1'");
    const { status, stderr } = run(line);
    expect(stderr).not.toContain("URL rejected");
    expect(status).toBe(CONNECT_REFUSED);
  });

  it.each(forgivenByTheBrowser)(
    "would fail unnormalised (%s), so the above is not vacuous",
    (_name, recorded, before) => {
      // The previous implementation's output, pinned byte for byte.
      const line = formatCurl(entry(recorded), { absolute: false });
      expect(line).toBe(before);
      const { status, stderr } = run(line);
      expect(stderr).toContain("URL rejected");
      expect(status).toBe(MALFORMED_URL);
    },
  );

  it("parses every control character, in the path, the query and the fragment", async () => {
    // 0x01–0x20 plus DEL. An argument to `sh -c` can't carry a NUL.
    const codes = [...Array.from({ length: 0x20 }, (_, index) => index + 1), 0x7f];
    const results = await runAll(
      codes.flatMap((code) => {
        const raw = String.fromCharCode(code);
        return [
          `http://127.0.0.1:1/p${raw}q`,
          `http://127.0.0.1:1/v1?q=a${raw}b`,
          `http://127.0.0.1:1/v1#f${raw}g`,
        ].map((url) => ({ line: formatCurl(entry(url)) }));
      }),
    );
    const rejected = results.filter(({ status }) => status !== CONNECT_REFUSED);
    expect(rejected.map(({ line }) => line)).toEqual([]);
  });

  // Pins the exact WHATWG-vs-curl gap (docs/ext/metrics.md), so a change in either parser surfaces
  // here.
  it("rejects exactly the hostname characters WHATWG keeps and curl will not", async () => {
    const probes: { character: string; line: string }[] = [];
    for (let code = 0x21; code <= 0x7e; code += 1) {
      const character = String.fromCharCode(code);
      const recorded = `http://a${character}b.test:49152/v1`;
      let hostname: string;
      try {
        hostname = new URL(recorded).hostname;
      } catch {
        continue; // The platform rejects it too; never reaches a line.
      }
      // Otherwise the character moved elsewhere in the URL and isn't a hostname question.
      if (hostname !== `a${character}b.test`) continue;
      // `--resolve` is read after curl has judged the host, so it only avoids a DNS lookup.
      probes.push({
        character,
        line: `${formatCurl(entry(recorded))} --resolve '*:49152:127.0.0.1'`,
      });
    }
    const rejected: string[] = [];
    const reached: string[] = [];
    for (const { character, status, stderr } of await runAll(probes)) {
      if (status === MALFORMED_URL) {
        expect(stderr).toContain("Bad hostname");
        rejected.push(character);
      } else reached.push(character);
    }
    expect(rejected.join("")).toBe("!\"$&'()*+,;=`{}");
    // Non-vacuity: most of the swept characters got past curl's URL parser.
    expect(reached.length).toBeGreaterThan(rejected.length);
  });

  it("could not have encoded its way out of that class, which is why it does not try", () => {
    // curl percent-decodes a host before validating it, so escaping changes nothing. `%2E` still
    // connects, which proves the decode step.
    expect(run(`curl --globoff 'http://a%21b.test:49152/v1'`).status).toBe(MALFORMED_URL);
    expect(run(`curl --globoff 'http://127%2E0%2E0%2E1:1/v1'`).status).toBe(CONNECT_REFUSED);
  });

  it("runs a line carrying masks, a glob bracket, whitespace and a secret", () => {
    const line = formatCurl(
      entry(`https://${REDACTED}:${REDACTED}@127.0.0.1:1/items[1]?q=a b&access_token=s3cret`),
    );
    expect(line).toContain(`https://${REDACTED}:${REDACTED}@127.0.0.1:1`);
    expect(line).toContain(`access_token=${REDACTED}`);
    expect(line).not.toContain("s3cret");
    expect(line).not.toContain("%5Bredacted%5D");
    const { status, stderr } = run(line);
    expect(stderr).not.toContain("bad range");
    expect(stderr).not.toContain("URL rejected");
    expect(status).toBe(CONNECT_REFUSED);
  });
});
