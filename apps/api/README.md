# @e4/post-scorer-api

Cloudflare Worker that serves the post-scorer over HTTP. Free `/api/v1/score`
runs the grader server-side. The paid `/api/v1/pro/fixes` and `/api/v1/pro/optimize`
routes are implemented and license-gated. The public `post-scorer-web` UI calls
`/score` only.

## Contract
See [API.md](./API.md). That file is the canonical contract.

## Local dev
```bash
npm install --save-dev wrangler   # first time only
npm run dev                       # wrangler dev on http://localhost:8787
```
Test the free endpoint:
```bash
curl -s -X POST http://localhost:8787/api/v1/score \
  -H 'content-type: application/json' -H 'origin: http://localhost:8788' \
  -d '{"text":"Tab bar can float now, so the same nav works as a rounded card."}'
```

## Tests
```bash
node --test
```

## Deploy
Merging to `main` in this repo does **not** deploy the Worker. There is no
GitHub Action for `wrangler deploy`. After a merge, deploy by hand from
`apps/api`:

```bash
npx wrangler deploy
```

`ALLOWED_ORIGINS` covers local Pages dev and `https://post-scorer-web.pages.dev`.
The Worker also allows HTTPS preview hosts matching `*.post-scorer-web.pages.dev`.

## Rate limiting
`/score` and `/pro/*` use an in-memory per-isolate limiter: 30 requests per IP
per minute. That is best-effort. Isolates do not share counts, so a determined
client can exceed it. Add a Cloudflare WAF rate-limiting rule on
`/api/v1/score` as the durable backstop.

## Secrets
Set with `wrangler secret put <NAME>`. Do not commit values.

- `GEMINI_API_KEY` — LLM grading. If it is missing or the model call fails,
  `/score` returns a heuristic grade with `predictionSource: "features"` and a
  `fallbackReason`.
- `ENQUEUE_TOKEN`, `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`,
  `X_ACCESS_TOKEN_SECRET` — needed only for deferred auto-posts. Until those
  are configured, `POST /api/v1/pending` returns `501 NOT_CONFIGURED` and
  deferral stays off. The auto-poster then publishes immediately.

## Model fallback
The grader tries `gemini-flash-latest`, then `gemini-3.5-flash-lite`,
`gemini-3.8-flash`, and `gemini-flash-lite-latest`. Override the first model
with `GEMINI_MODEL`. Errors are sanitized before they are logged or returned.
