# Post-scorer API — contract (v1)

This file is the canonical contract. `post-scorer-web` may keep a copy for its UI, but this repo owns the API.

Base URL: the deployed Worker (e.g. `https://post-scorer-api.e4-post-scorer-api.workers.dev`).
All routes are under `/api/v1/`. All error responses are `{ "error": string, "code": string }`.
CORS allows the origins in `ALLOWED_ORIGINS`, plus HTTPS Cloudflare Pages preview hosts matching `*.post-scorer-web.pages.dev`.

## GET /api/v1/health
`200 → { "ok": true, "version": "0.4.0", "llmConfigured": bool, "deferralConfigured": bool }`

`llmConfigured` is true when the Worker has a `GEMINI_API_KEY` binding. It does not prove the key works.
`deferralConfigured` is true only when `ENQUEUE_TOKEN` and the four X posting secrets are present.

## POST /api/v1/score  (free)
Request:
```json
{ "text": "your draft", "hasMedia": false, "mediaType": null, "hasLinkInReply": false }
```
- `text` (string, required, trimmed, non-empty)
- `hasMedia` (bool), `mediaType` (`null` | `"image"` | `"video"`), `hasLinkInReply` (bool)
- Body capped at 8192 bytes.
- Drafts over 280 characters are still scored. The response sets `overLimit: true`.

The grade is identical on every plan: an LLM-informed score run server-side with
the operator's `GEMINI_API_KEY`. Without that secret, or if the model call fails,
it degrades to the deterministic heuristic grade (`predictionSource: "features"`,
`critique: null`). Fallback is explicit: `fallbackReason` is `"no-gemini-key"` or
`"model-call-failed"`. `predictionError` carries a sanitized model error when one exists.

Response `200`:
```json
{
  "score": 68,
  "subscores": { "engagement": 70, "safety": 90, "reach": 96, "hook": 78, "clarity": 100, "save": 64 },
  "issues": [],
  "critique": "one-line semantic read, or null on the deterministic path",
  "fixesAvailable": 0,
  "tier": "free",
  "predictionSource": "hybrid",
  "version": "0.4.0",
  "overLimit": false,
  "charCount": 77,
  "charLimit": 280,
  "fallbackReason": null,
  "predictionError": null
}
```
`subscores.save` is the 0–100 bookmark/saveability score. It is tracked separately
from likes and from `subscores.engagement`. Existing fields are unchanged;
`post-scorer-web` should read `subscores.save` when it wants the save signal.
Named issues may now include `dm-bait` ("comment X and I'll DM you") alongside
`reply-bait` (generic engagement bait). Short punchy text-only humor is not
flagged `no-media`.

Errors: `400 BAD_REQUEST`, `405 METHOD_NOT_ALLOWED`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED` (with `Retry-After`).

## POST /api/v1/pro/*  (paid — the tools that CHANGE the post)
The grade is free (above); what's gated here is turning it into written fixes and
auto-rewriting. Auth: `Authorization: Bearer <license-key>` — Ed25519, verified
offline via WebCrypto. Missing → `401 UNAUTHENTICATED`; invalid → `401 UNLICENSED`.
Rate-limited like `/score`. Uses the operator's `GEMINI_API_KEY`; without it,
`/fixes` still returns deterministic guidance and `/optimize` reports `no-llm`.
Do not ship pro algorithm code to any public surface — these run server-side only.

- **POST /api/v1/pro/fixes** → `{ score, subscores, issues, critique, suggestions[], tier, predictionSource }`
- **POST /api/v1/pro/optimize** → `{ best: { text, evaluation }, iterations[], improved, reason, targetReached, tier }`
  - optional body knobs: `targetScore` (1–100, default 85), `maxIterations` (1–5, default 3), `constraints` (string).

## POST /api/v1/pending  (auto-post deferral)
Used by the auto-poster, not the public UI. Requires `Authorization: Bearer <ENQUEUE_TOKEN>`.
If `ENQUEUE_TOKEN` or the X posting secrets are missing, the Worker returns
`501 NOT_CONFIGURED` and deferral stays off. The auto-poster then posts immediately.

(When accounts + Stripe land, mint the bearer license on subscribe — nothing in
these routes changes.)
