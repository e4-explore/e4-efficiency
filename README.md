# project-update-auto-poster

A Claude Code skill that drops a "self-marketer" into any GitHub repo. Every
merge to `main` becomes a short, in-voice post on X with a screenshot of the
change — or, when the change is an interaction (drag/reorder, expand, tab
switch, hover reveal), a short screen recording of that interaction — no human
in the loop.

Built for builders who'd rather ship than tweet.

## What it does

When a commit lands on `main`:

1. A GitHub Actions workflow fires.
2. The workflow asks Gemini (free tier) to segment the push into 1-4 distinct
   changes — most pushes are one coherent change and get exactly one; a push
   that bundles a few separate tweaks (the common "worked on one thing,
   noticed a couple others, fixed those too" case) gets one short line per
   change, most user-facing first — using the merged PR's title/body and
   recent commit history for the "why", plus candidate paths per change on
   your deployed site most likely to show it.
3. Playwright + Chromium screenshots those paths per change. It also *drives*
   the page to the affected component: a deterministic navigation step (works on
   any catalog/SPA — types the component's name into a search/filter box and
   clicks the result, or clicks the nav item, expanding collapsed groups until it
   appears, then confirms it actually arrived) runs first, then a vision loop
   refines the state — focusing a field or opening a dropdown to reveal a
   focus/open-state change, preferring a frame-filling all-variants view over a
   lone element on an empty canvas — capturing a frame after each step and
   picking the best of the full page, an element close-up, and the interactive
   frames. (Never triggers mutating/financial/account/send actions; on by
   default, steerable per repo with `interaction-hints`.)
   A change the model flags as an interaction/motion is instead *recorded*: it
   drives the real interaction (drag a row to reorder, expand a panel, switch a
   tab) with a synthetic cursor and saves a short mp4 (needs ffmpeg — present on
   GitHub-hosted runners; falls back to a still otherwise). On by default,
   disable with `interaction-videos: false`. Recordings get a cinematic zoom
   camera: after the showcase interaction lands, the view ease-zooms into the
   result, holds, and eases back out — rendered live in the page so it stays
   pixel-sharp. On by default, disable with `zoom-camera: false`.
4. A vision pass verifies each image actually shows its change; if it doesn't,
   the model maps that change's files to the repo's route files to find where
   it renders and retries there. If nothing can be confirmed to show the change,
   that line posts **text-only** rather than attaching a wrong image (e.g. a
   generic landing page).
5. Up to 4 images (X's own per-post limit) — or a single video (X allows either,
   never both) — are uploaded to X and the post is published with them attached.

## Install

Two ways in — see [docs/setup.md](docs/setup.md) for the full walkthrough
(including X credentials).

### A. Reference the composite action (recommended)

The consumer repo keeps only a thin caller workflow that pins the shared action
by tag; fixes propagate on the next run with no re-vendoring:

```yaml
# .github/workflows/auto-post.yml
name: Auto-post project update
on:
  push:
    branches: [main]
    paths-ignore: ['.github/auto-post/history.jsonl']
  workflow_dispatch:
    inputs:
      sha: { required: true, type: string }
      dry-run: { required: false, type: boolean, default: false }
permissions:
  contents: write
  pull-requests: read
concurrency:
  group: auto-post
  cancel-in-progress: false
jobs:
  post:
    # `[skip post]` in a commit message suppresses the post for that commit
    # only — e.g. the commit that installs this workflow. Omit to post normally.
    if: ${{ !contains(github.event.head_commit.message, '[skip post]') }}
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: e4-explore/e4-efficiency/actions/auto-post@v1
        with:
          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}
          x-api-key: ${{ secrets.X_API_KEY }}
          x-api-secret: ${{ secrets.X_API_SECRET }}
          x-access-token: ${{ secrets.X_ACCESS_TOKEN }}
          x-access-token-secret: ${{ secrets.X_ACCESS_TOKEN_SECRET }}
          homepage-url: https://your-app.example.com
          routes: '["/", "/features"]'
          deploy-gate-health-url: https://your-app.example.com/api/health
          sha: ${{ github.event.inputs.sha }}
          before-sha: ${{ github.event.before }}
          dry-run: ${{ github.event.inputs.dry-run }}
```

Full input list: [`actions/auto-post/README.md`](actions/auto-post/README.md).

### Draft mode (tap to post, no X API)

X charges per post, so draft mode never calls the X API. On Saturday, or on a
manual run, the action picks the single most marketable change since the last
pick, writes the post, and opens a GitHub issue labeled `x-draft` with a
tap-to-post link. A push trigger is not needed: batching looks at merges since
the last pick. Gemini is optional; without `GEMINI_API_KEY` the issue uses a
simple template and says so.

```yaml
# .github/workflows/auto-post.yml
name: Draft weekly X post
on:
  schedule:
    - cron: '0 14 * * 6'
  workflow_dispatch:
    inputs:
      dry-run: { required: false, type: boolean, default: false }
permissions:
  contents: write
  pull-requests: read
  issues: write
concurrency:
  group: auto-post
  cancel-in-progress: false
jobs:
  draft:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: e4-explore/e4-efficiency/actions/auto-post@v1
        with:
          mode: draft
          batch-posts: 'true'
          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}
          homepage-url: https://your-app.example.com
          routes: '["/", "/features"]'
          dry-run: ${{ github.event.inputs.dry-run }}
```

`issues: write` lets the default `GITHUB_TOKEN` create the issue. Existing
per-merge callers keep working until they switch. To keep weekly X API posting,
set `batch-posts: 'true'` and `mode: auto`.

**Always pass `before-sha: ${{ github.event.before }}`.** GitHub's single-commit
diff for a merge commit is always computed against its *first* parent, so only
content unique to the *second* parent shows up. A `git pull`-created merge
commit (resolving a rejected push) typically puts your own unpublished work as
the first parent — since it's on the branch you had checked out — and the
freshly-fetched remote commit as the second, so the diff shows the remote's
content, not yours. (A normal feature-branch or PR merge, where `main` is
first parent and the feature branch is second, usually isn't affected the same
way.) `before-sha` removes the ambiguity entirely by diffing the whole push's
true net range instead of relying on parent order.

**Landing the workflow without it posting about its own install commit:** put
`[skip post]` in that commit's message (the `if:` guard above skips only that
commit; `[skip post]` also works as a permanent per-commit opt-out in auto-post
mode). Draft mode ignores `[skip post]`, because drafting is free and each
draft is reviewed.

**Preview before going live:** trigger the workflow manually with
`dry-run: true` — it drafts the post and screenshots the site but does not
publish to X or write history; the draft + image show up in the run's job
summary. Great for a first-time install once secrets are set.

**Static sites (e.g. Storybook on Vercel):** there's no `/api/health`, so omit
`deploy-gate-health-url`. `homepage-url` is the base origin and `routes` are
paths appended to it — for a query-routed Storybook use
`homepage-url: https://your-app.vercel.app` with
`routes: '["/?path=/story/welcome--start"]'`.

### B. Vendored (self-contained)

```bash
git clone https://github.com/e4-explore/e4-efficiency.git ~/skills/auto-poster
cd <your-target-repo>
~/skills/auto-poster/install.sh .
```

Copies the workflow + `post.mjs` into `.github/`. No external action dependency.

## Voice

The voice is hardcoded inside `templates/post.mjs` — single voice for every
project the skill is installed in, by design. Edit the `VOICE` constant in
that file to change it for all future installs.

Current voice: Ethan texting a friend a screen recording of something he just
made. One thing a viewer would notice, plus a reason, reaction, or dry aside.
One or two short beats, ideally under 160 characters. Mixed casing and "..."
are fine. One reaction emoji is allowed. No hashtags, em dashes, corporate
"we", launch hype, or changelog phrasing. Fixes, refactors, docs, and other
changes a visitor would not notice are skipped by default.

## What's in v1

- ✅ Two delivery models: referenced composite action (pin `@v1`) or vendored
- ✅ Triggers on push to `main` via GitHub Actions
- ✅ Backfill mode: manually run against any specific commit SHA
- ✅ Auto-posts (no review step)
- ✅ Direct X API via OAuth 1.0a (supports media upload)
- ✅ Draft mode: weekly pick opens a GitHub issue with a tap-to-post link and never calls the X API
- ✅ Weekly batching: one marketable change per Saturday run, or skip
- ✅ Gemini free tier with a model-fallback chain (survives retired model ids)
- ✅ Three image sources (first match wins): static `cover.png` → local
  preview build of the pushed code → deployed homepage URL
- ✅ Optional deploy-gate: wait until the deploy serves the pushed commit
  before screenshotting (no stale-UI screenshots)
- ✅ Multi-route screenshots with Gemini vision picking the most engaging shot
- ✅ Element close-up: the diff is mapped to the changed component and the
  screenshot zooms into it (full-page shot as fallback)
- ✅ Interactive shots: a bounded, vision-driven loop drives the page (clicks,
  hovers, theme/tab toggles, opening menus) to reach a compelling state and
  captures the best frame — safety-gated against destructive/financial actions
- ✅ Interaction videos: a change flagged as interaction/motion (drag/reorder,
  expand, tab switch, hover reveal) is recorded — the loop drives the real
  interaction with a synthetic cursor and posts a short mp4 instead of a still
  (needs ffmpeg; falls back to a still). On by default (`interaction-videos`)
- ✅ Zoom camera: recorded clips ease-zoom into the showcase interaction, hold
  on the result, and ease back out — cinematic FocuSee-style framing with the
  cursor riding along, live in the page and pixel-sharp. On by default
  (`zoom-camera`); purely presentational, degrades to a flat clip on trouble
- ✅ Scripted flows: a repo can define product flows in natural language
  (`config.json` `flows`); when a matching interaction change lands, Gemini
  walks the steps and a click-following camera zooms on each click, pans to the
  next, and punches in on the result. Falls back to the autonomous recorder
- ✅ Vision verification: a shot that doesn't visibly show the change triggers
  a widened route search over the repo's page files before falling back
- ✅ Bundled changes: a push with a few distinct, separately-noticeable
  changes (not just one feature) gets one line + one image per change, up to
  4 (X's own per-post image limit) — single-change pushes are unaffected
- ✅ PR title/body + recent commit subjects feed the draft, so the post can say
  *why* a change matters, not just what it did
- ✅ Editor pass: draft is rewritten to one plain idea a visitor would care about
- ✅ Invisible merges (fixes, refactors, docs, chores) are skipped by default
- ✅ A few alternate drafts are scored, and the best voice-compliant one is kept
- ✅ Post history memory committed back (as a real identity, so Vercel doesn't
  block it) and fed into the prompt so hooks vary over time
- ✅ Optional commit-link toggle
- ✅ Single hardcoded voice

## What's deliberately not in the thin slice

These are real features, just out of scope for v1. Don't add inline — open
an issue first.

- Approval queue after a draft issue is opened
- Batch backfill (post a range of commits in one run)
- Engagement-based learning (likes/impressions feeding back into the prompt —
  requires X analytics beyond the free API tier)
- Turning skip-invisible-changes off (skipping is on by default)
- Multiple social platforms (Bluesky, Mastodon, LinkedIn)
- Multiple X accounts per repo
- Per-project voice overrides
- A/B testing post variants
- Reply threads for changes too big for a single post

## Why GitHub Actions, not a hosted webhook receiver?

Zero infrastructure to host. Secrets stay in the repo. Every install is
self-contained. When you want cross-repo features (a unified posting queue,
shared analytics), that's the moment to graduate to a hosted service — not
before.

## Releasing

Releases are automated. Every merge to `main` runs
[`.github/workflows/release.yml`](.github/workflows/release.yml), which moves the
floating **`v1`** tag to the merged commit and cuts the next immutable
**`v1.x.0`** tag. Consumers that pin `uses: e4-explore/e4-efficiency/actions/auto-post@v1`
pick up the change on their next run with no re-vendoring — so shipping is just
"merge to `main`", no manual tagging or tag permissions required. (You can also
run the workflow by hand from the Actions tab via **workflow_dispatch**.)

## Cost

- Gemini (flash-latest / flash-lite): free tier covers ~1500 requests/day. One
  post per merge is comfortably within that.
- GitHub Actions: free tier covers 2000 minutes/month on public repos
  (unlimited), and each post-run takes ~1 minute.
- X API: auto mode still publishes through the API. Draft mode does not call
  the X API at all; you tap the issue link and post from the X app.
