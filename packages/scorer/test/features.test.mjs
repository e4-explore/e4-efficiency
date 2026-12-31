import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFeatures } from '../src/platforms/x/index.mjs';

test('counts links, hashtags, mentions', () => {
  const f = extractFeatures('check this out https://example.com #build #ship @jack @dorsey');
  assert.equal(f.linkCount, 1);
  assert.equal(f.hasBodyLink, true);
  assert.equal(f.hashtags, 2);
  assert.equal(f.mentions, 2);
});

test('does not count an email @ as a mention', () => {
  const f = extractFeatures('reach me at a@b.com');
  assert.equal(f.mentions, 0);
});

test('detects reply invitation via question', () => {
  assert.equal(extractFeatures('what would you build first?').invitesReply, true);
  assert.equal(extractFeatures('shipped a new dashboard today.').invitesReply, false);
});

test('caps ratio flags shouting but not short acronyms', () => {
  assert.ok(extractFeatures('THIS IS A HUGE ANNOUNCEMENT TODAY').capsRatio > 0.6);
  assert.ok(extractFeatures('the API is live').capsRatio < 0.6); // an acronym isn't shouting
});

test('media flags carry through from object input', () => {
  const f = extractFeatures({ text: 'new clip', hasMedia: true, mediaType: 'video' });
  assert.equal(f.hasMedia, true);
  assert.equal(f.mediaType, 'video');
});

test('emoji counting', () => {
  assert.equal(extractFeatures('ship it 🚀🔥').emoji, 2);
});

test('flags em dashes and specific statements', () => {
  assert.equal(extractFeatures('Tab bar can float now — same nav, two layouts.').hasEmDash, true);
  assert.equal(extractFeatures('Tab bar can float now, so the same nav works as a rounded card.').specificStatement, true);
  assert.equal(extractFeatures('Tab bar can float now. Which layout do you use?').specificStatement, false);
});

test('detects a line-1 concrete artifact: number, before/after, or exact prompt', () => {
  assert.equal(extractFeatures('cut onboarding from 3 minutes to 30 seconds.').openingArtifact, true);
  assert.equal(extractFeatures('"rewrite this as a punchy one-liner" is the whole prompt.').openingArtifact, true);
  assert.equal(extractFeatures('0 replies on the last 12 posts.').openingArtifact, true);
  assert.equal(extractFeatures('custom cursors. Say less').openingArtifact, false);
});

test('detects punchy text-only humor and ignores product captions', () => {
  assert.equal(extractFeatures('custom cursors. Say less 👻').punchyTextOnly, true);
  assert.equal(extractFeatures("vibecoding my webflow site so I don't have to pay them 😅").punchyTextOnly, true);
  assert.equal(extractFeatures('I made the tab bar float, so the same nav can sit as a rounded card or run edge to edge.').punchyTextOnly, false);
});

test('splits generic bait, DM lead magnets, and one specific reply prompt', () => {
  assert.equal(extractFeatures('what do you think?').genericEngagementBait, true);
  assert.equal(extractFeatures('comment GUIDE and I\'ll DM you the prompt').dmLeadMagnet, true);
  assert.equal(extractFeatures('Tab bar can float now. Which layout do you use?').specificReplyPrompt, true);
  assert.equal(extractFeatures('Tab bar can float now. Which layout do you use?').genericEngagementBait, false);
  assert.equal(extractFeatures('cut load time from 3 minutes to 30 seconds.').genuineTension, true);
});
