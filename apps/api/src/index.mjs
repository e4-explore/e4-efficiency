// Cloudflare Worker entry for the post-scorer API. Routes everything under
// /api/v1/. Zero dependencies; the free scorer is bundled by wrangler.
import { json, error, corsHeaders } from './http.mjs';
import { VERSION } from '../../../packages/scorer/src/index.mjs';
import { handleScore } from './score.mjs';
import { handlePro } from './pro.mjs';
import { createRateLimiter } from './ratelimit.mjs';
import { handleEnqueue, fireDue } from './pending.mjs';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const { pathname } = url;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (pathname === '/api/v1/health' && request.method === 'GET') {
      return json({
        ok: true,
        version: VERSION,
        llmConfigured: Boolean(env?.GEMINI_API_KEY),
        deferralConfigured: Boolean(env?.ENQUEUE_TOKEN && env?.X_API_KEY && env?.X_API_SECRET && env?.X_ACCESS_TOKEN && env?.X_ACCESS_TOKEN_SECRET),
      }, { origin, env });
    }

    if (pathname === '/api/v1/score') {
      if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', 'Use POST.', { status: 405, origin, env });
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      const rl = limiter.check(ip);
      if (!rl.allowed) {
        return error('RATE_LIMITED', 'Too many requests.', { status: 429, origin, env, headers: { 'Retry-After': String(rl.retryAfter) } });
      }
      return handleScore(request, env, origin);
    }

    if (pathname.startsWith('/api/v1/pro/')) {
      // Paid tools: /pro/fixes (written fixes) and /pro/optimize (auto-rewrite).
      // Gated by `Authorization: Bearer <license-key>` (verified in handlePro).
      // The grade itself is free — see /api/v1/score. Rate-limited like /score
      // since each call can fan out to several LLM round-trips.
      if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', 'Use POST.', { status: 405, origin, env });
      const action = pathname.slice('/api/v1/pro/'.length);
      if (action !== 'fixes' && action !== 'optimize') return error('NOT_FOUND', 'Unknown route.', { status: 404, origin, env });
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      const rl = limiter.check(ip);
      if (!rl.allowed) {
        return error('RATE_LIMITED', 'Too many requests.', { status: 429, origin, env, headers: { 'Retry-After': String(rl.retryAfter) } });
      }
      return handlePro(request, env, origin, action);
    }

    // Deferred-post queue. Auth via `Authorization: Bearer <ENQUEUE_TOKEN>`.
    // No CORS allowlist — this is a server-to-server call from the auto-post
    // action, not a browser flow.
    if (pathname === '/api/v1/pending') {
      if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', 'Use POST.', { status: 405, origin, env });
      return handleEnqueue(request, env, origin);
    }

    return error('NOT_FOUND', 'Unknown route.', { status: 404, origin, env });
  },

  // Cron trigger: */5 * * * * (see wrangler.toml). Fires deferred posts whose
  // run_at has arrived. Wrapped in waitUntil so the response returns immediately
  // while KV work continues.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fireDue(env));
  },
};
