// node --test actions/auto-post/batch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLlmRanks, isUiPath, pickBatchCandidate, rankChange } from './batch.mjs';

test('ranks a new capability above polish and ignores a fix', () => {
  assert.equal(rankChange({ message: 'feat: snap to grid and resize', files: [{ filename: 'src/Board.tsx' }] }).rank, 3);
  assert.equal(rankChange({ message: 'polish padding on the card', files: [{ filename: 'src/Card.tsx' }] }).rank, 1);
  assert.equal(rankChange({ message: 'fix: parse json', files: [{ filename: 'src/parse.mjs' }] }).rank, 0);
});

test('does not treat every .ts file as UI, and does not zero A/B test', () => {
  assert.equal(isUiPath('lib/parse.ts'), false);
  assert.equal(isUiPath('app/api/oembed/route.ts'), false);
  assert.equal(isUiPath('app/(site)/page.tsx'), true);
  assert.equal(isUiPath('components/home/head-viewer.tsx'), true);
  assert.equal(rankChange({
    message: 'Remove the unused /api/oembed route',
    files: [{ filename: 'lib/oembed.ts', additions: 0, deletions: 40 }],
  }).rank, 0);
  assert.ok(rankChange({
    message: 'Project Front Row: build with designers in the code, A/B test on mobile web',
    prBody: 'Adds a project writeup visitors can open from the work list, with the mobile A/B test notes.',
    files: [{ filename: 'components/home/work-section.tsx', additions: 40, deletions: 4 }],
  }).rank >= 1);
});

test('does not let record, new, or toggle alone decide the rank', () => {
  assert.equal(rankChange({
    message: 'Record player fixes, a smoother editor, and burrow on the homepage TV',
    files: [{ filename: 'components/objects/ObjectView.tsx', additions: 20, deletions: 8 }],
  }).rank, 0);
  assert.equal(rankChange({
    message: 'A dot for new likes',
    files: [{ filename: 'components/LikeButton.tsx', additions: 12, deletions: 2 }],
  }).rank, 1);
  assert.equal(rankChange({
    message: 'Home: work toggle matches the role dropdown size',
    files: [{ filename: 'components/home/work-section.tsx', additions: 4, deletions: 4 }],
  }).rank, 1);
});

test('large visitor-facing UI changes rank as capabilities', () => {
  const burrow = rankChange({
    message: 'Recommend with a name and a note, and the site becomes burrow',
    prBody: 'Visitors can recommend on the page itself with a name and a note. The site is called burrow.',
    files: Array.from({ length: 12 }, (_, i) => ({ filename: `components/rec/${i}.tsx`, additions: 80, deletions: 10 })),
  });
  assert.equal(burrow.rank, 3);

  const head = rankChange({
    message: 'About: interactive 3D head replaces the photo',
    prBody: 'Replaces the About photo with an interactive 3D model of my head. Hovering or tapping snaps it to look there.',
    files: [
      { filename: 'components/home/about-section.tsx', additions: 80, deletions: 20 },
      { filename: 'components/home/head-viewer.tsx', additions: 220, deletions: 0 },
      { filename: 'public/models/head.glb', additions: 0, deletions: 0 },
    ],
  });
  assert.equal(head.rank, 3);
  assert.equal(head.demo, 2);
});

test('picks the capability and skips a week of fixes', () => {
  const picked = pickBatchCandidate([
    { sha: 'a', message: 'fix: typo', files: [{ filename: 'src/a.ts' }], date: '2026-12-02' },
    { sha: 'b', message: 'feat: snap to grid', files: [{ filename: 'src/Board.tsx' }], date: '2026-12-01' },
  ], { lastPostedAt: '2026-11-20T00:00:00Z', now: new Date('2026-12-06T00:00:00Z') });
  assert.equal(picked.pick.sha, 'b');

  const skipped = pickBatchCandidate([
    { sha: 'c', message: 'docs: rewrite setup', files: [{ filename: 'docs/setup.md' }], date: '2026-12-03' },
  ]);
  assert.equal(skipped.pick, null);
});

test('skips when the last post is under 5 days ago unless something launched', () => {
  const polish = pickBatchCandidate([
    { sha: 'p', message: 'polish card padding', files: [{ filename: 'src/Card.tsx' }], date: '2026-12-05' },
  ], { lastPostedAt: '2026-12-03T00:00:00Z', now: new Date('2026-12-06T00:00:00Z') });
  assert.equal(polish.pick, null);

  const launch = pickBatchCandidate([
    { sha: 'n', message: 'feat: snap to grid', files: [{ filename: 'src/Board.tsx' }], date: '2026-12-05' },
  ], { lastPostedAt: '2026-12-03T00:00:00Z', now: new Date('2026-12-06T00:00:00Z') });
  assert.equal(launch.pick.sha, 'n');
});

test('LLM ranks override the heuristic when present', () => {
  const ranked = applyLlmRanks([
    { sha: 'aaa1111', message: 'toggle size', files: [{ filename: 'components/a.tsx' }] },
  ], [{ sha: 'aaa1111', rank: 3, demo: 2, reason: 'new interactive head' }]);
  assert.equal(ranked[0].rank, 3);
  assert.equal(ranked[0].rankSource, 'llm');
  assert.equal(ranked[0].reason, 'new interactive head');
});
