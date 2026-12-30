// node --test actions/auto-post/batch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBatchCandidate, rankChange } from './batch.mjs';

test('ranks a new capability above polish and ignores a fix', () => {
  assert.equal(rankChange({ message: 'feat: snap to grid and resize', files: [{ filename: 'src/Board.tsx' }] }).rank, 3);
  assert.equal(rankChange({ message: 'polish padding on the card', files: [{ filename: 'src/Card.tsx' }] }).rank, 1);
  assert.equal(rankChange({ message: 'fix: parse json', files: [{ filename: 'src/parse.mjs' }] }).rank, 0);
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
