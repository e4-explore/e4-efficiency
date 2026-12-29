// node --test actions/auto-post/gemini.test.mjs
// Covers gemini()'s handling of overloaded, unavailable and refused models.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { gemini } from './post.mjs';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const [MAIN, LITE, OLD] = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];

// statusFor(model, nthCallToThatModel) -> HTTP status
function setup(statusFor, remainingMs = 240_000) {
  const calls = [];
  const waits = [];
  globalThis.fetch = async (url) => {
    const model = String(url).match(/models\/([^:]+):/)[1];
    calls.push(model);
    const status = statusFor(model, calls.filter((m) => m === model).length);
    const ok = { candidates: [{ content: { parts: [{ text: JSON.stringify({ model }) }] } }] };
    return new Response(status === 200 ? JSON.stringify(ok) : `error ${status}`, { status });
  };
  const budget = { remainingMs };
  const run = () => gemini([{ text: 'hi' }], { wait: async (ms) => { waits.push(ms); }, budget });
  return { calls, waits, budget, run };
}

test('an overloaded model falls through to the next one', async () => {
  const t = setup((m) => (m === MAIN ? 503 : 200));
  assert.deepEqual(await t.run(), { model: LITE });
  assert.deepEqual(t.calls, [MAIN, MAIN, MAIN, LITE]);
  assert.deepEqual(t.waits, [2000, 5000]);
});

test('waits and goes round again when every model is overloaded', async () => {
  const t = setup((m, n) => (m === MAIN && n > 3 ? 200 : 503));
  assert.deepEqual(await t.run(), { model: MAIN });
  assert.ok(t.waits.includes(30_000));
  assert.equal(t.budget.remainingMs, 210_000);
});

test('gives up after the last round, naming every model', async () => {
  const t = setup(() => 503);
  await assert.rejects(t.run(), (e) => [MAIN, LITE, OLD].every((m) => e.message.includes(m)));
  assert.deepEqual(t.waits.filter((w) => w >= 30_000), [30_000, 60_000, 120_000]);
});

test('long waits stop once the run budget is spent', async () => {
  const t = setup(() => 503, 40_000);
  await assert.rejects(t.run(), /503/);
  assert.deepEqual(t.waits.filter((w) => w >= 30_000), [30_000]);
});

test('out of credits (429) stops at once', async () => {
  const t = setup(() => 429);
  await assert.rejects(t.run(), /429/);
  assert.deepEqual(t.calls, [MAIN]);
  assert.deepEqual(t.waits, []);
});

test('a backup without quota does not stop an overloaded model from recovering', async () => {
  const t = setup((m, n) => (m === MAIN ? (n > 3 ? 200 : 503) : 429));
  assert.deepEqual(await t.run(), { model: MAIN });
  assert.equal(t.calls.filter((m) => m === LITE).length, 1);
});

test('unavailable models (404) are skipped without waiting', async () => {
  const t = setup((m) => (m === OLD ? 200 : 404));
  assert.deepEqual(await t.run(), { model: OLD });
  assert.deepEqual(t.waits, []);
});
