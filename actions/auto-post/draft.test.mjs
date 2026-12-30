// node --test actions/auto-post/draft.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyChangeVisibility,
  clipPostText,
  isInvisiblePath,
  pickBestDraft,
} from './post.mjs';

test('clipPostText keeps short posts and breaks long ones on a word', () => {
  assert.equal(clipPostText('short post'), 'short post');
  const long = `${'word '.repeat(80)}end`;
  const clipped = clipPostText(long, 40);
  assert.ok(clipped.length <= 40);
  assert.ok(!clipped.endsWith('wor'));
});

test('docs, tests, and workflow files count as invisible paths', () => {
  assert.equal(isInvisiblePath('README.md'), true);
  assert.equal(isInvisiblePath('docs/setup.md'), true);
  assert.equal(isInvisiblePath('.github/workflows/auto-post.yml'), true);
  assert.equal(isInvisiblePath('src/components/TabBar.tsx'), false);
});

test('classifyChangeVisibility skips docs and internal fixes with no UI files', () => {
  assert.equal(classifyChangeVisibility({
    message: 'docs: rewrite the setup guide',
    files: [{ filename: 'docs/setup.md' }],
  }).skip, true);
  assert.equal(classifyChangeVisibility({
    message: 'fix: parse gemini json',
    files: [{ filename: '.github/auto-post/post.mjs' }],
  }).skip, true);
  assert.equal(classifyChangeVisibility({
    message: 'feat: floating tab bar',
    files: [{ filename: 'src/components/TabBar.tsx' }],
  }).skip, false);
  assert.equal(classifyChangeVisibility({
    message: 'feat: floating tab bar [skip post]',
    files: [{ filename: 'src/components/TabBar.tsx' }],
  }).skip, true);
  assert.equal(classifyChangeVisibility({
    message: 'feat: floating tab bar [skip post]',
    files: [{ filename: 'src/components/TabBar.tsx' }],
    honorSkipPost: false,
  }).skip, false);
});

test('pickBestDraft prefers a clean statement over a higher-scoring question', () => {
  const statement = 'Tab bar can float now, so the same nav works as a rounded card or full-bleed.';
  const question = 'Tab bar can float now, so the same nav works as a rounded card or full-bleed. Which layout do you use?';
  const best = pickBestDraft(
    [question, statement],
    [{ score: 80, issues: [] }, { score: 49, issues: [{ lever: 'reply-bait' }] }],
  );
  assert.equal(best.text, statement);
});
