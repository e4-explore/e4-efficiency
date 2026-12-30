// node --test actions/auto-post/draft-mode.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDraftIssueBody,
  createDraftIssue,
  draftedShasFromIssues,
  draftIssueTitle,
  encodeIntentUrl,
  isXApiUrl,
  latestPick,
  listDraftIssues,
  parseShaMarker,
  resolvePostMode,
  templateAttachNote,
  templateDraftPost,
} from './draft.mjs';

test('batched runs default to draft; explicit auto keeps X API posting', () => {
  assert.equal(resolvePostMode({ batchPosts: false, mode: '' }), 'auto');
  assert.equal(resolvePostMode({ batchPosts: true, mode: '' }), 'draft');
  assert.equal(resolvePostMode({ batchPosts: true, mode: 'auto' }), 'auto');
  assert.equal(resolvePostMode({ batchPosts: false, mode: 'draft' }), 'draft');
});

test('intent URL encodes spaces, punctuation, and unicode', () => {
  const text = 'I made the tab bar float, so nav can sit as a card.';
  const url = encodeIntentUrl(text);
  assert.equal(url.startsWith('https://x.com/intent/post?text='), true);
  assert.equal(url.includes(' '), false);
  assert.equal(decodeURIComponent(url.split('text=')[1]), text);

  const tricky = 'Shipped A&B + 100% "quotes"\nand a second line — wait, no dash.';
  const encoded = encodeIntentUrl(tricky);
  assert.equal(encoded.includes('&'), false);
  assert.equal(encoded.includes('\n'), false);
  assert.equal(decodeURIComponent(encoded.split('text=')[1]), tricky);
  assert.match(encodeIntentUrl('café'), /caf%C3%A9/);
});

test('issue body includes post text, count, tap link, attach note, and merge/PR', () => {
  const postText = 'I made the tab bar float, so the same nav can sit as a rounded card or run edge to edge.';
  const body = buildDraftIssueBody({
    postText,
    attachNote: 'clip of the tab bar switching between floating and full-bleed',
    repo: 'e4-explore/e4-components',
    sha: 'abcdef1234567890',
    pr: { number: 12, title: 'Float the tab bar', html_url: 'https://github.com/e4-explore/e4-components/pull/12' },
    commitMessage: 'feat: floating tab bar',
  });
  assert.match(body, /I made the tab bar float/);
  assert.match(body, new RegExp(`\\*\\*Characters:\\*\\* ${postText.length} / 280`));
  assert.match(body, /https:\/\/x\.com\/intent\/post\?text=/);
  assert.equal(body.includes(encodeIntentUrl(postText)), true);
  assert.match(body, /clip of the tab bar switching between floating and full-bleed/);
  assert.match(body, /e4-explore\/e4-components/);
  assert.match(body, /abcdef1/);
  assert.match(body, /#12 Float the tab bar/);
  assert.match(body, /<!-- x-draft sha:abcdef1234567890 -->/);
  assert.equal(parseShaMarker(body), 'abcdef1234567890');
  assert.equal(draftIssueTitle(postText).startsWith('X draft: '), true);
});

test('missing Gemini key is called out in the issue body', () => {
  const body = buildDraftIssueBody({
    postText: templateDraftPost({ message: 'feat: snap to grid', prTitle: 'Snap to grid' }),
    attachNote: 'Screenshot of the board.',
    repo: 'e4-explore/portfolio',
    sha: '1234567',
    geminiFallback: true,
  });
  assert.match(body, /GEMINI_API_KEY was missing/);
  assert.match(body, /simple template/);
});

test('template draft is a plain sentence without repo blurb, skip tag, or PR number', () => {
  const text = templateDraftPost({
    message: "Record player fixes, a smoother editor, and burrow on the homepage's TV (#36) [skip post]",
    prTitle: "Record player fixes, a smoother editor, and burrow on the homepage's TV",
    projectContext: 'Customizable personal page where anyone can curate things.',
  });
  assert.equal(text.startsWith('I made '), false);
  assert.equal(/\[skip post\]/i.test(text), false);
  assert.equal(/#\d+/.test(text), false);
  assert.equal(/customizable personal page/i.test(text), false);
  assert.equal(/^[A-Z]/.test(text), false);
  assert.ok(text.split(/\s+/).length <= 12);

  const labeled = templateDraftPost({ prTitle: 'About: interactive 3D head replaces the photo [skip post]' });
  assert.equal(labeled, '3D head for the about section');

  const renamed = templateDraftPost({ prTitle: 'Recommend with a name and a note, and the site becomes burrow' });
  assert.equal(renamed, 'recommend with a name and a note. also renamed to burrow');

  const groves = templateDraftPost({ prTitle: 'The Groves: sit or lie on the rest of the furniture [skip post]' });
  assert.equal(groves, 'sit or lie on the rest of the furniture');
  assert.equal(/visitors can|is now called/i.test(renamed), false);

  const attach = templateAttachNote({
    message: 'Home: work toggle matches the role dropdown size [skip post] (#27)',
    prTitle: 'Home: work toggle matches the role dropdown size [skip post]',
    files: [{ filename: 'components/home/work-section.tsx' }],
  });
  assert.equal(/\[skip post\]/i.test(attach), false);
  assert.equal(/#\d+/.test(attach), false);
});

test('draft issue creation talks only to GitHub, never the X API', async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET' });
    if (String(url).includes('/labels')) {
      return new Response('{}', { status: 201 });
    }
    if (String(url).endsWith('/issues') && opts.method === 'POST') {
      return new Response(JSON.stringify({ number: 9, html_url: 'https://github.com/e4-explore/portfolio/issues/9' }), { status: 201 });
    }
    return new Response('[]', { status: 200 });
  };

  const issue = await createDraftIssue({
    fetchImpl,
    repo: 'e4-explore/portfolio',
    token: 'ghs_test',
    title: 'X draft: I made snap to grid.',
    body: buildDraftIssueBody({
      postText: 'I made snap to grid.',
      attachNote: 'Screenshot of the board.',
      repo: 'e4-explore/portfolio',
      sha: 'deadbeef',
    }),
  });

  assert.equal(issue.number, 9);
  assert.ok(calls.length >= 2);
  for (const call of calls) {
    assert.equal(isXApiUrl(call.url), false, `unexpected X API call: ${call.url}`);
    assert.match(call.url, /^https:\/\/api\.github\.com\//);
    assert.equal(/twitter-api|api\.twitter|api\.x\.com/i.test(call.url), false);
  }
});

test('previous x-draft issues mark a sha as already picked', async () => {
  const fetchImpl = async () => new Response(JSON.stringify([
    { body: '<!-- x-draft sha:aaa1111 -->\nhello', created_at: '2026-12-20T14:00:00Z' },
    { body: '<!-- x-draft sha:bbb2222 -->\nhello', created_at: '2026-12-27T14:00:00Z' },
    { pull_request: {}, body: '<!-- x-draft sha:ccc3333 -->' },
  ]), { status: 200 });
  const issues = await listDraftIssues({ fetchImpl, repo: 'e4-explore/mystack', token: 'ghs_test' });
  const shas = draftedShasFromIssues(issues);
  assert.equal(shas.has('aaa1111'), true);
  assert.equal(shas.has('bbb2222'), true);
  assert.equal(shas.has('ccc3333'), false);
  assert.equal(latestPick({ issues }).sha, 'bbb2222');
});
