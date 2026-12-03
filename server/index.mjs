// ---------------------------------------------------------------------------
// Dead Air LLM proxy
//
// POST /api/reply -> an OpenAI-compatible /chat/completions provider, with one
// automatic fallback provider.
//
// - Providers come only from the environment (server/.env). Nothing about a
//   specific vendor, URL, model, or key is hardcoded here.
// - Main is tried once; on a retryable failure the fallback is tried once.
// - Binds to 127.0.0.1: it is a local dev proxy, not a public service.
// - Never logs caller text, prompts, upstream bodies, or keys.
// - If every provider fails, a non-2xx status is returned so the browser falls
//   back to RULES.
//
// The same handler could run as a serverless function for a deployed demo;
// that is intentionally not built here.
// ---------------------------------------------------------------------------

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  MAX_BODY_BYTES,
  buildMessages,
  parseModelOutput,
  validateRequest,
} from "./validate.mjs";

const DEFAULT_PORT = 8787;

/** Per-attempt timeout when the environment does not set one. */
const DEFAULT_ATTEMPT_TIMEOUT_MS = 4000;

/**
 * Hard ceiling for all attempts together. The browser gives up at 9 s, so this
 * stays under it even if the per-attempt timeouts are misconfigured.
 */
const TOTAL_BUDGET_MS = 8500;

/** Do not start an attempt with less than this left in the budget. */
const MIN_ATTEMPT_MS = 250;

// ---------------------------------------------------------------------------
// .env loader (no dependency). Existing environment variables win.
// ---------------------------------------------------------------------------

export function loadEnvFile(filePath, env = process.env) {
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || line.trimStart().startsWith("#")) continue;
    let value = match[2];
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (env[match[1]] === undefined) env[match[1]] = value;
  }
}

// ---------------------------------------------------------------------------
// Provider configuration
// ---------------------------------------------------------------------------

function readText(env, name) {
  const value = env[name];
  return typeof value === "string" ? value.trim() : "";
}

function readTimeout(env, name) {
  const parsed = Number.parseInt(readText(env, name), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ATTEMPT_TIMEOUT_MS;
}

const PROVIDER_VARS = [
  {
    label: "main",
    baseUrl: "LLM_BASE_URL",
    apiKey: "LLM_API_KEY",
    model: "LLM_MODEL",
    timeout: "LLM_TIMEOUT_MS",
  },
  {
    label: "fallback",
    baseUrl: "LLM_FALLBACK_BASE_URL",
    apiKey: "LLM_FALLBACK_API_KEY",
    model: "LLM_FALLBACK_MODEL",
    timeout: "LLM_FALLBACK_TIMEOUT_MS",
  },
];

/**
 * Build the ordered provider list from the environment. A provider is used
 * only when its key, base URL, and model are all set. Order: main, fallback.
 */
export function resolveProviders(env) {
  const providers = [];
  for (const vars of PROVIDER_VARS) {
    const apiKey = readText(env, vars.apiKey);
    const baseUrl = readText(env, vars.baseUrl);
    const model = readText(env, vars.model);
    if (!apiKey || !baseUrl || !model) continue;
    providers.push({
      label: vars.label,
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiKey,
      model,
      timeoutMs: readTimeout(env, vars.timeout),
    });
  }
  return providers;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

/** Read the request body, enforcing MAX_BODY_BYTES. Resolves to a string or "TOO_LARGE". */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      resolve("TOO_LARGE");
      return;
    }

    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        resolve("TOO_LARGE");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// One provider attempt
// ---------------------------------------------------------------------------

const isAbort = (err) => err instanceof Error && err.name === "AbortError";

/**
 * Make exactly one attempt against one provider.
 * Resolves to { ok: true, parsed } or { ok: false, status, reason }.
 * `reason` is a short code, safe to log. It never contains upstream content.
 * The timer is always cleared.
 */
async function callProvider(provider, request, fetchFn, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fail = (status, reason) => ({ ok: false, status, reason });

  try {
    let upstream;
    try {
      upstream = await fetchFn(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          messages: buildMessages(request),
          // Low temperature keeps the JSON reliable. The generous token cap
          // leaves room for models that spend tokens on reasoning before the
          // reply; a tight cap can return empty content.
          temperature: 0.2,
          max_tokens: 600,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      return isAbort(err) ? fail(504, "timeout") : fail(502, "network");
    }

    if (!upstream.ok) {
      // Never read or forward the upstream body: it can echo the prompt.
      try {
        await upstream.body?.cancel();
      } catch {
        /* ignore */
      }
      return fail(502, `http_${upstream.status}`);
    }

    let data;
    try {
      data = await upstream.json();
    } catch (err) {
      return isAbort(err) ? fail(504, "timeout") : fail(502, "bad_json");
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim() === "") {
      return fail(502, "no_content");
    }

    const parsed = parseModelOutput(content);
    if (parsed === null) return fail(502, "invalid_output");

    return { ok: true, parsed };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

async function handleReply(req, res, { env, fetchFn, log, totalBudgetMs }) {
  const body = await readBody(req);
  if (body === "TOO_LARGE") {
    // Stop reading the rest of the upload, but only after the 413 has flushed.
    res.on("finish", () => req.destroy());
    sendJson(res, 413, { error: "Request too large." }, { Connection: "close" });
    return;
  }

  let json;
  try {
    json = JSON.parse(body);
  } catch {
    sendJson(res, 400, { error: "Invalid JSON." });
    return;
  }

  // Local validation errors are final. They never reach a provider.
  const checked = validateRequest(json);
  if (!checked.ok) {
    sendJson(res, 400, { error: checked.error });
    return;
  }
  const request = checked.value;

  const providers = resolveProviders(env);
  if (providers.length === 0) {
    sendJson(res, 503, { error: "LLM is not configured." });
    return;
  }

  // One attempt per provider, in order, inside a shared time budget.
  const deadline = Date.now() + totalBudgetMs;
  let last = { status: 502, reason: "unavailable" };

  for (let i = 0; i < providers.length; i += 1) {
    const provider = providers[i];
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) break;

    const startedAt = Date.now();
    const attempt = await callProvider(
      provider,
      request,
      fetchFn,
      Math.min(provider.timeoutMs, remaining)
    );
    const latency = Date.now() - startedAt;

    if (attempt.ok) {
      log(`llm: provider=${provider.label} status=ok latency=${latency}ms`);
      sendJson(res, 200, { ...attempt.parsed, source: "llm" });
      return;
    }

    last = attempt;
    const next = providers[i + 1];
    log(
      `llm: provider=${provider.label} status=error reason=${attempt.reason} ` +
        `latency=${latency}ms${next ? `; trying ${next.label}` : ""}`
    );
  }

  sendJson(res, last.status, {
    error: last.status === 504 ? "Upstream timed out." : "Upstream request failed.",
  });
}

/**
 * Create the HTTP server. `env`, `fetchFn`, `log`, and `totalBudgetMs` are
 * injectable for tests. The default logger is silent.
 */
export function createReplyServer({
  env = process.env,
  fetchFn = globalThis.fetch,
  log = () => {},
  totalBudgetMs = TOTAL_BUDGET_MS,
} = {}) {
  return http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

    if (pathname !== "/api/reply") {
      sendJson(res, 404, { error: "Not found." });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
      return;
    }

    handleReply(req, res, { env, fetchFn, log, totalBudgetMs }).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: "Internal error." });
      else res.end();
    });
  });
}

// ---------------------------------------------------------------------------
// Entry point (only when run directly: `node server/index.mjs`)
// ---------------------------------------------------------------------------

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), ".env"));

  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createReplyServer({ log: (line) => console.log(line) });
  server.listen(port, "127.0.0.1", () => {
    const labels = resolveProviders(process.env).map((p) => p.label);
    console.log(`Dead Air LLM proxy listening on http://127.0.0.1:${port}`);
    console.log(
      labels.length > 0
        ? `Providers configured: ${labels.join(", ")}`
        : "Providers configured: none (replies use RULES)"
    );
  });
}
