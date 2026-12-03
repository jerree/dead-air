import { test } from "node:test";
import assert from "node:assert/strict";
import { createReplyServer, resolveProviders } from "./index.mjs";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const business = {
  name: "Bella & Sons Plumbing",
  services: ["Leaking tap", "Blocked drain", "Hot water", "Emergency call-out"],
  hours: "Mon-Fri 7am-6pm",
  alertTo: "the owner",
};

const CALLER_TEXT = "I need a blocked drain fixed";
const DETERMINISTIC = "When would you like us to come out?";

const goodBody = {
  mode: "receptionist",
  text: CALLER_TEXT,
  history: [],
  business,
  deterministicReply: DETERMINISTIC,
};

const MAIN = {
  LLM_BASE_URL: "https://main.example/v1/",
  LLM_API_KEY: "main-secret-key-111",
  LLM_MODEL: "main-model",
};
const FALLBACK = {
  LLM_FALLBACK_BASE_URL: "https://fallback.example/v1",
  LLM_FALLBACK_API_KEY: "fallback-secret-key-222",
  LLM_FALLBACK_MODEL: "fallback-model",
};
const BOTH = { ...MAIN, ...FALLBACK };
const SECRETS = [MAIN.LLM_API_KEY, FALLBACK.LLM_FALLBACK_API_KEY];

const GOOD_CONTENT = '{"reply":"Of course. When suits you?"}';
const GOOD_RESPONSE = { reply: "Of course. When suits you?", source: "llm" };

// Fake upstream behaviours. Each is (url, init) => Promise<response-like>.
const completion = (content) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
});
const succeed = async () => completion(GOOD_CONTENT);
const httpError = (status) => async () => ({
  ok: false,
  status,
  // Upstream error bodies can echo the prompt and the key; they must never leak.
  json: async () => ({ error: `echo ${CALLER_TEXT} ${MAIN.LLM_API_KEY}` }),
});
const networkError = async () => {
  throw new TypeError("fetch failed");
};
const hangUntilAbort = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    });
  });
const returns = (content) => async () => completion(content);

/**
 * Start a server with its own environment and a fake upstream, run `run`, then
 * always shut down. `handlers.main` / `handlers.fallback` pick the behaviour.
 */
async function withServer(env, run, options = {}) {
  const calls = { main: [], fallback: [] };
  const handlers = { main: succeed, fallback: succeed };
  const lines = [];

  const fetchFn = async (url, init) => {
    const which = new URL(url).host === "main.example" ? "main" : "fallback";
    calls[which].push({ url, init });
    return handlers[which](url, init);
  };

  const server = createReplyServer({ env, fetchFn, log: (line) => lines.push(line), ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const post = (body, raw) =>
    fetch(`${base}/api/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    });

  try {
    await run({ post, base, calls, handlers, lines });
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
  }
}

// ---------------------------------------------------------------------------
// Main succeeds
// ---------------------------------------------------------------------------

test("main succeeds: 200 with source llm, fallback is never called", async () => {
  await withServer(BOTH, async ({ post, calls, lines }) => {
    const res = await post(goodBody);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), GOOD_RESPONSE);
    assert.equal(calls.main.length, 1);
    assert.equal(calls.fallback.length, 0);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^llm: provider=main status=ok latency=\d+ms$/);
  });
});

// ---------------------------------------------------------------------------
// Output contract: the reply text is all that matters
// ---------------------------------------------------------------------------

test("extra keys are ignored: invented intents and unknown services do not fail", async () => {
  // Real models return values like these. They must not trigger the fallback.
  const extras = [
    '{"reply":"Of course. When suits you?","intent":"inform_hours"}',
    '{"reply":"Of course. When suits you?","intent":"schedule"}',
    '{"reply":"Of course. When suits you?","intent":"connect_call"}',
    '{"reply":"Of course. When suits you?","intent":"confirm_booking"}',
    '{"reply":"Of course. When suits you?","intent":"scam"}',
    '{"reply":"Of course. When suits you?","booking":{"service":"Roof repair"}}',
    '{"reply":"Of course. When suits you?","booking":"Blocked drain","confidence":0.9}',
    '```json\n{"reply":"Of course. When suits you?","intent":"book","booking":{}}\n```',
  ];
  for (const content of extras) {
    await withServer(BOTH, async ({ post, calls, handlers }) => {
      handlers.main = returns(content);
      const res = await post(goodBody);
      assert.equal(res.status, 200, content);
      // Only the reply text and the source come back. Extras are dropped.
      assert.deepEqual(await res.json(), GOOD_RESPONSE, content);
      assert.equal(calls.main.length, 1, content);
      assert.equal(calls.fallback.length, 0, "fallback only when a provider really fails");
    });
  }
});

test("the upstream request asks for a reply only, with a roomy token cap", async () => {
  await withServer(MAIN, async ({ post, calls }) => {
    await post(goodBody);
    const sent = JSON.parse(calls.main[0].init.body);

    assert.equal(sent.max_tokens, 600);
    assert.equal(sent.temperature, 0.2);
    // No provider-specific parameters: exactly these four fields.
    assert.deepEqual(Object.keys(sent).sort(), ["max_tokens", "messages", "model", "temperature"]);

    const system = sent.messages[0].content;
    assert.match(system, /\{ "reply": string \}/);
    assert.doesNotMatch(system, /"booking"\??:/);
    assert.doesNotMatch(system, /"intent"\??:/);
  });
});

test("each provider is called with its own URL, key, and model", async () => {
  await withServer(BOTH, async ({ post, calls, handlers }) => {
    handlers.main = httpError(500);
    await post(goodBody);

    const [m] = calls.main;
    assert.equal(m.url, "https://main.example/v1/chat/completions"); // trailing slash trimmed
    assert.equal(m.init.headers.Authorization, `Bearer ${MAIN.LLM_API_KEY}`);
    assert.equal(JSON.parse(m.init.body).model, "main-model");

    const [f] = calls.fallback;
    assert.equal(f.url, "https://fallback.example/v1/chat/completions");
    assert.equal(f.init.headers.Authorization, `Bearer ${FALLBACK.LLM_FALLBACK_API_KEY}`);
    assert.equal(JSON.parse(f.init.body).model, "fallback-model");
  });
});

// ---------------------------------------------------------------------------
// Main fails, fallback succeeds
// ---------------------------------------------------------------------------

test("main returns non-2xx: fallback answers", async () => {
  await withServer(BOTH, async ({ post, calls, handlers, lines }) => {
    handlers.main = httpError(500);
    const res = await post(goodBody);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), GOOD_RESPONSE);
    assert.equal(calls.main.length, 1);
    assert.equal(calls.fallback.length, 1);
    assert.match(lines[0], /provider=main status=error reason=http_500 .*; trying fallback$/);
    assert.match(lines[1], /^llm: provider=fallback status=ok/);
  });
});

test("main has a network error: fallback answers", async () => {
  await withServer(BOTH, async ({ post, calls, handlers }) => {
    handlers.main = networkError;
    const res = await post(goodBody);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).source, "llm");
    assert.equal(calls.fallback.length, 1);
  });
});

test("main times out: fallback answers", async () => {
  await withServer({ ...BOTH, LLM_TIMEOUT_MS: "60" }, async ({ post, calls, handlers, lines }) => {
    handlers.main = hangUntilAbort;
    const startedAt = Date.now();
    const res = await post(goodBody);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), GOOD_RESPONSE);
    assert.ok(Date.now() - startedAt < 2000, "should not wait on the hung provider");
    assert.equal(calls.main.length, 1);
    assert.equal(calls.fallback.length, 1);
    assert.match(lines[0], /provider=main status=error reason=timeout/);
  });
});

test("main returns unusable output: fallback answers", async () => {
  const unusable = {
    "not JSON text": returns("not json"),
    "empty reply": returns('{"reply":""}'),
    "whitespace reply": returns('{"reply":"   "}'),
    "missing reply key": returns('{"intent":"book"}'),
    "empty content": returns("   "),
    "no choices": async () => ({ ok: true, status: 200, json: async () => ({ choices: [] }) }),
    "body is not JSON": async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    }),
  };

  for (const [name, behaviour] of Object.entries(unusable)) {
    await withServer(BOTH, async ({ post, calls, handlers }) => {
      handlers.main = behaviour;
      const res = await post(goodBody);
      assert.equal(res.status, 200, name);
      assert.deepEqual(await res.json(), GOOD_RESPONSE, name);
      assert.equal(calls.main.length, 1, name);
      assert.equal(calls.fallback.length, 1, name);
    });
  }
});

// ---------------------------------------------------------------------------
// Both fail
// ---------------------------------------------------------------------------

test("both fail: non-2xx, one attempt each, no loops", async () => {
  await withServer(BOTH, async ({ post, calls, handlers }) => {
    handlers.main = httpError(500);
    handlers.fallback = httpError(503);
    const res = await post(goodBody);
    assert.equal(res.status, 502);
    assert.equal(calls.main.length, 1);
    assert.equal(calls.fallback.length, 1);
  });
});

test("both fail: the last failure decides the status", async () => {
  await withServer({ ...BOTH, LLM_TIMEOUT_MS: "60", LLM_FALLBACK_TIMEOUT_MS: "60" }, async (t) => {
    t.handlers.main = httpError(500);
    t.handlers.fallback = hangUntilAbort;
    assert.equal((await t.post(goodBody)).status, 504); // fallback timed out last

    t.handlers.main = hangUntilAbort;
    t.handlers.fallback = networkError;
    assert.equal((await t.post(goodBody)).status, 502); // fallback network error last
  });
});

// ---------------------------------------------------------------------------
// Which providers are configured
// ---------------------------------------------------------------------------

test("only main configured: main is used and nothing else is tried", async () => {
  await withServer(MAIN, async ({ post, calls, handlers }) => {
    assert.equal((await post(goodBody)).status, 200);
    assert.equal(calls.main.length, 1);
    assert.equal(calls.fallback.length, 0);

    handlers.main = httpError(500);
    assert.equal((await post(goodBody)).status, 502);
    assert.equal(calls.main.length, 2);
    assert.equal(calls.fallback.length, 0);
  });
});

test("only fallback configured: it is used on its own", async () => {
  await withServer(FALLBACK, async ({ post, calls, lines }) => {
    const res = await post(goodBody);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), GOOD_RESPONSE);
    assert.equal(calls.main.length, 0);
    assert.equal(calls.fallback.length, 1);
    assert.match(lines[0], /provider=fallback status=ok/);
  });
});

test("neither configured: 503 and no upstream call", async () => {
  await withServer({}, async ({ post, calls }) => {
    assert.equal((await post(goodBody)).status, 503);
    assert.equal(calls.main.length + calls.fallback.length, 0);
  });
});

test("a provider missing its key, URL, or model counts as not configured", async () => {
  const partial = [
    { LLM_API_KEY: "k", LLM_BASE_URL: "https://main.example/v1" }, // no model
    { LLM_API_KEY: "k", LLM_MODEL: "m" }, // no base URL
    { LLM_BASE_URL: "https://main.example/v1", LLM_MODEL: "m" }, // no key
    { ...MAIN, LLM_API_KEY: "   " }, // blank key
  ];
  for (const env of partial) {
    await withServer(env, async ({ post, calls }) => {
      assert.equal((await post(goodBody)).status, 503, JSON.stringify(Object.keys(env)));
      assert.equal(calls.main.length + calls.fallback.length, 0);
    });
  }
});

// ---------------------------------------------------------------------------
// Local errors never reach a provider
// ---------------------------------------------------------------------------

test("local validation errors do not trigger any provider", async () => {
  await withServer(BOTH, async ({ post, base, calls }) => {
    assert.equal((await post(null, "{not json")).status, 400);
    assert.equal((await post({ ...goodBody, mode: "admin" })).status, 400);
    assert.equal((await post({ ...goodBody, text: "" })).status, 400);
    assert.equal((await post({ ...goodBody, deterministicReply: "" })).status, 400);
    assert.equal((await post({ ...goodBody, business: undefined })).status, 400);
    assert.equal((await post({ ...goodBody, text: "x".repeat(9000) })).status, 413);
    assert.equal((await fetch(`${base}/nope`, { method: "POST" })).status, 404);

    const get = await fetch(`${base}/api/reply`, { method: "GET" });
    assert.equal(get.status, 405);
    assert.equal(get.headers.get("allow"), "POST");

    assert.equal(calls.main.length + calls.fallback.length, 0);
  });
});

// ---------------------------------------------------------------------------
// Nothing sensitive leaves the proxy
// ---------------------------------------------------------------------------

test("keys, caller text, and prompts never appear in responses or logs", async () => {
  const scenarios = [
    { main: succeed, fallback: succeed },
    { main: httpError(500), fallback: succeed },
    { main: httpError(500), fallback: httpError(500) },
    { main: returns("not json"), fallback: returns("also not json") },
  ];

  for (const scenario of scenarios) {
    await withServer(BOTH, async ({ post, handlers, lines }) => {
      Object.assign(handlers, scenario);
      const res = await post(goodBody);
      const seen = [await res.text(), ...lines].join("\n");

      for (const forbidden of [...SECRETS, CALLER_TEXT, DETERMINISTIC, "Bearer", "Authorization"]) {
        assert.equal(seen.includes(forbidden), false, `leaked: ${forbidden}`);
      }
      assert.ok(lines.length >= 1, "each request is logged");
    });
  }
});

// ---------------------------------------------------------------------------
// Time budget and timers
// ---------------------------------------------------------------------------

test("a shared budget caps total time even if per-attempt timeouts are huge", async () => {
  const env = { ...BOTH, LLM_TIMEOUT_MS: "60000", LLM_FALLBACK_TIMEOUT_MS: "60000" };
  await withServer(
    env,
    async ({ post, calls, handlers }) => {
      handlers.main = hangUntilAbort;
      handlers.fallback = hangUntilAbort;
      const startedAt = Date.now();
      const res = await post(goodBody);
      assert.equal(res.status, 504);
      assert.ok(Date.now() - startedAt < 3000, "must not run for the configured 60 s");
      // Main used the whole budget, so there was no room for a fallback attempt.
      assert.equal(calls.fallback.length, 0);
    },
    { totalBudgetMs: 400 }
  );
});

test("the fallback gets only the time that is left", async () => {
  const env = { ...BOTH, LLM_TIMEOUT_MS: "100", LLM_FALLBACK_TIMEOUT_MS: "60000" };
  await withServer(
    env,
    async ({ post, calls, handlers }) => {
      handlers.main = hangUntilAbort; // uses ~100 ms
      handlers.fallback = hangUntilAbort; // would hang for 60 s without the budget
      const startedAt = Date.now();
      const res = await post(goodBody);
      assert.equal(res.status, 504);
      assert.ok(Date.now() - startedAt < 3000);
      assert.equal(calls.main.length, 1);
      assert.equal(calls.fallback.length, 1);
    },
    { totalBudgetMs: 600 }
  );
});

// ---------------------------------------------------------------------------
// resolveProviders
// ---------------------------------------------------------------------------

test("resolveProviders: order, defaults, overrides, and trimming", () => {
  const providers = resolveProviders({
    ...BOTH,
    LLM_BASE_URL: "  https://main.example/v1///  ",
    LLM_FALLBACK_TIMEOUT_MS: "2500",
  });
  assert.deepEqual(
    providers.map((p) => [p.label, p.baseUrl, p.model, p.timeoutMs]),
    [
      ["main", "https://main.example/v1", "main-model", 4000],
      ["fallback", "https://fallback.example/v1", "fallback-model", 2500],
    ]
  );
});

test("resolveProviders: bad timeout values fall back to the default", () => {
  for (const bad of ["", "abc", "0", "-5", "NaN"]) {
    const [main] = resolveProviders({ ...MAIN, LLM_TIMEOUT_MS: bad });
    assert.equal(main.timeoutMs, 4000, `value: ${JSON.stringify(bad)}`);
  }
});

test("resolveProviders: hardcodes nothing", () => {
  assert.deepEqual(resolveProviders({}), []);
  assert.deepEqual(resolveProviders({ LLM_API_KEY: "k" }), []);
});
