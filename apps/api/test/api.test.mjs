import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';

const ORIGIN = 'https://scorer.example';
const env = { ALLOWED_ORIGINS: ORIGIN };

// A valid pro license signed by the embedded production key (same one the
// scorer-pro tests use). No GEMINI_API_KEY in `env`, so the pro handlers run
// deterministically (no network) — enough to exercise the auth gate + shapes.
const DEV_LICENSE = 'v1.eyJzdWIiOiJlNC1leHBsb3JlLW93bmVyIiwicGxhbiI6InBybyIsImlhdCI6MTc4NTczNzAwMX0.H_mfGyUmZa5lbHrOeXJGwAsKkouGETviQ6Ym3tzGsR4X44pa-rRinIWvxWtuBiphSEPFBWw4aCYuj22y1mRJDA';

export function req(path, { method = 'GET', body, origin = ORIGIN, headers = {} } = {}) {
  const h = { origin, ...headers };
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    h['content-type'] = 'application/json';
    h['content-length'] = String(payload.length);
  }
  return new Request(`https://api.local${path}`, { method, headers: h, body: payload });
}

test('GET /api/v1/health returns ok + version, with CORS for an allowed origin', async () => {
  const res = await worker.fetch(req('/api/v1/health'), env);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(typeof j.version, 'string');
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
});

test('OPTIONS preflight returns 204 with CORS for an allowed origin', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'OPTIONS' }), env);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
});

test('disallowed origin gets no CORS header', async () => {
  const res = await worker.fetch(req('/api/v1/health', { origin: 'https://evil.example' }), env);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('unknown route returns 404 with error shape', async () => {
  const res = await worker.fetch(req('/nope'), env);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'NOT_FOUND');
});

test('POST /api/v1/score returns the score shape for a real draft', async () => {
  const res = await worker.fetch(
    req('/api/v1/score', { method: 'POST', body: { text: 'what would you build first?', hasMedia: false, mediaType: null, hasLinkInReply: false } }),
    env,
  );
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(typeof j.score, 'number');
  for (const k of ['engagement', 'safety', 'reach', 'hook', 'clarity', 'save']) assert.equal(typeof j.subscores[k], 'number');
  assert.ok(Array.isArray(j.issues));
  assert.equal(j.tier, 'free');
  assert.equal(typeof j.version, 'string');
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
});

test('score reports predictionSource features when no Gemini key is configured', async () => {
  const res = await worker.fetch(
    req('/api/v1/score', { method: 'POST', body: { text: 'Tab bar can float now, so the same nav works as a rounded card.' } }),
    env,
  );
  const j = await res.json();
  assert.equal(j.predictionSource, 'features');
  assert.equal(j.fallbackReason, 'no-gemini-key');
  assert.equal(j.critique, null);
});

test('score reports model-call-failed when a configured key cannot grade', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response('permission denied', { status: 403 });
  try {
    const res = await worker.fetch(
      req('/api/v1/score', { method: 'POST', body: { text: 'Tab bar can float now, so the same nav works as a rounded card.' } }),
      { ...env, GEMINI_API_KEY: 'test-key-not-real' },
    );
    const j = await res.json();
    assert.equal(j.predictionSource, 'features');
    assert.equal(j.fallbackReason, 'model-call-failed');
    assert.equal(typeof j.predictionError, 'string');
    assert.ok(!j.predictionError.includes('test-key-not-real'));
  } finally {
    globalThis.fetch = orig;
  }
});

test('score flags drafts over 280 characters without rejecting them', async () => {
  const text = `${'Tab bar can float now. '.repeat(20)}end`;
  assert.ok(text.length > 280);
  const res = await worker.fetch(
    req('/api/v1/score', { method: 'POST', body: { text, hasMedia: true, mediaType: 'image' } }),
    env,
  );
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.overLimit, true);
  assert.equal(j.charLimit, 280);
  assert.equal(j.charCount, text.trim().length);
});

test('Pages preview origins get CORS headers', async () => {
  const res = await worker.fetch(
    req('/api/v1/health', { origin: 'https://abc123.post-scorer-web.pages.dev' }),
    env,
  );
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://abc123.post-scorer-web.pages.dev');
});

test('score serves a cached grade when one exists (reproducibility)', async () => {
  const { gradeCacheKey } = await import('../src/score.mjs');
  const store = new Map();
  const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) };
  const cenv = { ALLOWED_ORIGINS: ORIGIN, GRADES: kv };
  const input = { text: 'a specific post to cache', hasMedia: false, mediaType: null, hasLinkInReply: false };
  // Pre-seed the cache with a sentinel payload under the exact key the handler computes.
  const key = await gradeCacheKey(input);
  store.set(key, JSON.stringify({ score: 777, subscores: {}, issues: [], critique: 'cached', fixesAvailable: 0, tier: 'free', predictionSource: 'hybrid', version: 'x' }));
  const res = await worker.fetch(req('/api/v1/score', { method: 'POST', body: { text: input.text } }), cenv);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.score, 777, 'returned the cached grade');
  assert.equal(j.critique, 'cached');
});

test('gradeCacheKey is stable for the same input and differs for different input', async () => {
  const { gradeCacheKey } = await import('../src/score.mjs');
  const a = { text: 'hello world', hasMedia: false, mediaType: null, hasLinkInReply: false };
  const b = { text: 'hello world', hasMedia: true, mediaType: 'video', hasLinkInReply: false };
  assert.equal(await gradeCacheKey(a), await gradeCacheKey(a));
  assert.notEqual(await gradeCacheKey(a), await gradeCacheKey(b));
});

test('score rejects empty text with 400', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'POST', body: { text: '  ' } }), env);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'BAD_REQUEST');
});

test('score rejects invalid JSON with 400', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'POST', body: '{not json' }), env);
  assert.equal(res.status, 400);
});

test('score rejects invalid mediaType with 400', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'POST', body: { text: 'hi', mediaType: 'gif' } }), env);
  assert.equal(res.status, 400);
});

test('score rejects an oversize body with 413', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'POST', body: { text: 'x'.repeat(9000) } }), env);
  assert.equal(res.status, 413);
});

test('score rejects GET with 405', async () => {
  const res = await worker.fetch(req('/api/v1/score', { method: 'GET' }), env);
  assert.equal(res.status, 405);
});

test('pro route rejects GET with 405', async () => {
  const res = await worker.fetch(req('/api/v1/pro/optimize', { method: 'GET' }), env);
  assert.equal(res.status, 405);
});

test('unknown pro action returns 404', async () => {
  const res = await worker.fetch(req('/api/v1/pro/bogus', { method: 'POST', body: { text: 'hi' } }), env);
  assert.equal(res.status, 404);
});

test('pro/fixes without a license returns 401 UNAUTHENTICATED', async () => {
  const res = await worker.fetch(req('/api/v1/pro/fixes', { method: 'POST', body: { text: 'we shipped a dashboard' } }), env);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'UNAUTHENTICATED');
});

test('pro/fixes with an invalid license returns 401 UNLICENSED', async () => {
  const res = await worker.fetch(
    req('/api/v1/pro/fixes', { method: 'POST', body: { text: 'we shipped a dashboard' }, headers: { authorization: 'Bearer garbage' } }),
    env,
  );
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'UNLICENSED');
});

test('pro/fixes with a valid license returns written suggestions', async () => {
  const res = await worker.fetch(
    req('/api/v1/pro/fixes', { method: 'POST', body: { text: 'we shipped a new dashboard today' }, headers: { authorization: `Bearer ${DEV_LICENSE}` } }),
    env,
  );
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.tier, 'pro');
  assert.ok(Array.isArray(j.suggestions) && j.suggestions.length > 0);
  assert.ok(j.suggestions.every((s) => typeof s.text === 'string' && s.text.length));
});

test('pro/optimize with a valid license returns a best version', async () => {
  const res = await worker.fetch(
    req('/api/v1/pro/optimize', { method: 'POST', body: { text: 'we shipped a new dashboard today', maxIterations: 2 }, headers: { authorization: `Bearer ${DEV_LICENSE}` } }),
    env,
  );
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.tier, 'pro');
  assert.equal(typeof j.best.text, 'string');
  assert.equal(j.reason, 'no-llm'); // no GEMINI key in test env → can't rewrite, returns the original as best
});
