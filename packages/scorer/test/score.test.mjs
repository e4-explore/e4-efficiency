import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/platforms/x/index.mjs';
import { reachMultiplier, lengthFactor, expectedValue } from '../src/platforms/x/score.mjs';
import { extractFeatures } from '../src/platforms/x/features.mjs';

test('deterministic evaluate returns a bounded score, subscores, and issues (no fix text)', async () => {
  const r = await evaluate('updated the settings page today');
  assert.ok(r.score >= 0 && r.score <= 100);
  for (const v of Object.values(r.subscores)) assert.ok(v >= 0 && v <= 100);
  assert.equal(r.tier, 'free');
  assert.ok(Array.isArray(r.issues));
  // Free tier withholds the "how": issues carry lever/subscore/severity, no text.
  for (const i of r.issues) {
    assert.ok(i.lever && i.subscore && i.severity);
    assert.equal(i.text, undefined);
  }
  assert.equal(r.fixesAvailable, r.issues.length);
});

test('a body link shows up as a reach lever and lowers the multiplier', () => {
  const withLink = reachMultiplier(extractFeatures('great read https://example.com'));
  const without = reachMultiplier(extractFeatures('great read, no link here'));
  assert.ok(withLink.multiplier < without.multiplier);
  assert.ok(withLink.levers.some((l) => l.lever === 'body-link' && l.subscore === 'reach'));
});

test('a reply-less statement is not flagged as reply-bait', async () => {
  const r = await evaluate({ text: 'Tab bar can float now, so the same nav works as a rounded card or full-bleed.', hasMedia: true, mediaType: 'image' });
  assert.ok(!r.issues.some((i) => i.lever === 'reply-bait'));
});

test('media boosts reach; video boosts more than image', () => {
  const none = reachMultiplier(extractFeatures({ text: 'x'.repeat(80) })).multiplier;
  const img = reachMultiplier(extractFeatures({ text: 'x'.repeat(80), hasMedia: true, mediaType: 'image' })).multiplier;
  const vid = reachMultiplier(extractFeatures({ text: 'x'.repeat(80), hasMedia: true, mediaType: 'video' })).multiplier;
  assert.ok(img > none);
  assert.ok(vid > img);
});

test('any hashtag penalizes reach and carry a count', () => {
  const tagged = reachMultiplier(extractFeatures('shipping a feature #build'));
  const clean = reachMultiplier(extractFeatures('shipping a feature for the catalog'));
  assert.ok(tagged.multiplier < clean.multiplier);
  const tag = tagged.levers.find((l) => l.lever === 'hashtags');
  assert.ok(tag && tag.count >= 1);
});

test('length factor peaks in the ideal band and flags a lever when off', () => {
  assert.equal(lengthFactor(extractFeatures('x'.repeat(40))).factor, 1);
  assert.equal(lengthFactor(extractFeatures('short')).lever, 'length-thin');
  assert.equal(lengthFactor(extractFeatures('3D head for the about section')).lever, null);
  assert.equal(lengthFactor(extractFeatures('3d head for the about section')).lever, null);
  assert.equal(lengthFactor(extractFeatures('renamed to burrow')).lever, null);
  const ethan = "Regular headshot wasn't enough apparently... made a 3D head for my about section.\n\nit spins until you hover or tap, then it turns and looks at you 👀";
  assert.equal(lengthFactor(extractFeatures(ethan)).lever, null);
  assert.equal(extractFeatures(ethan).emoji, 1);
  assert.equal(extractFeatures(ethan).changelog, false);
  assert.equal(extractFeatures('you can drop movie and book recs there now').invitesReply, false);
  assert.equal(extractFeatures('bye mystack... hello burrow').capsRatio < 0.6, true);
  assert.equal(lengthFactor(extractFeatures({ text: 'Snap to grid & resize', hasMedia: true, mediaType: 'video' })).lever, null);
  assert.ok(lengthFactor(extractFeatures('x'.repeat(275))).factor < 1);
});

test('a plain statement does not rank below the same line with generic bait', async () => {
  const statement = 'Tab bar can float now, so the same nav works as a rounded card or full-bleed.';
  const flat = await evaluate({ text: statement, hasMedia: true, mediaType: 'image' });
  const baity = await evaluate({ text: `${statement} What do you think?`, hasMedia: true, mediaType: 'image' });
  assert.ok(flat.score >= baity.score, `statement ${flat.score} should be >= bait ${baity.score}`);
  assert.ok(baity.issues.some((i) => i.lever === 'reply-bait'));
});

test('bookmarks/saves are a distinct subscore, higher on a reference post than a like-y aside', async () => {
  const reference = await evaluate('cut onboarding from 3 minutes to 30 seconds. the slow step was the email check.');
  const aside = await evaluate('custom cursors. Say less 👻');
  assert.equal(typeof reference.subscores.save, 'number');
  assert.ok(reference.subscores.save > aside.subscores.save, `reference save ${reference.subscores.save} should beat aside ${aside.subscores.save}`);
  assert.ok(reference.probabilities.bookmark > aside.probabilities.bookmark);
  assert.notEqual(reference.probabilities.bookmark, reference.probabilities.like);
});

test('opening on a concrete artifact raises the hook over a vague first line', async () => {
  const concrete = await evaluate('cut onboarding from 3 minutes to 30 seconds.');
  const vague = await evaluate('made onboarding faster for new people today.');
  assert.ok(concrete.subscores.hook > vague.subscores.hook, `concrete hook ${concrete.subscores.hook} vs vague ${vague.subscores.hook}`);
  assert.ok(concrete.score >= vague.score);
});

test('short punchy text-only humor is not flagged no-media; a product caption still is', async () => {
  const joke = await evaluate('custom cursors. Say less 👻');
  const caption = await evaluate('I made the tab bar float, so the same nav can sit as a rounded card or run edge to edge.');
  assert.ok(!joke.issues.some((i) => i.lever === 'no-media'));
  assert.ok(caption.issues.some((i) => i.lever === 'no-media'));
});

test('DM lead-magnet bait is penalized harder than a plain statement; one specific question is not reply-bait', async () => {
  const statement = 'Tab bar can float now, so the same nav works as a rounded card or full-bleed.';
  const flat = await evaluate({ text: statement, hasMedia: true, mediaType: 'image' });
  const dm = await evaluate({ text: `${statement} Comment GUIDE and I'll DM you.`, hasMedia: true, mediaType: 'image' });
  const specific = await evaluate({ text: `${statement} Which layout do you use?`, hasMedia: true, mediaType: 'image' });
  assert.ok(dm.issues.some((i) => i.lever === 'dm-bait'));
  assert.ok(dm.score < flat.score, `dm bait ${dm.score} should score below statement ${flat.score}`);
  assert.ok(!specific.issues.some((i) => i.lever === 'reply-bait'));
  assert.ok(!specific.issues.some((i) => i.lever === 'dm-bait'));
  assert.ok(specific.score >= dm.score);
});

test('a hashtag or em dash lowers the score, and emoji stays neutral', async () => {
  const statement = 'Tab bar can float now, so the same nav works as a rounded card or full-bleed.';
  const base = await evaluate({ text: statement, hasMedia: true, mediaType: 'image' });
  const tagged = await evaluate({ text: `${statement} #design`, hasMedia: true, mediaType: 'image' });
  const emoji = await evaluate({ text: `${statement} 📱`, hasMedia: true, mediaType: 'image' });
  const dashed = await evaluate({ text: 'Tab bar can float now — the same nav works as a rounded card or full-bleed.', hasMedia: true, mediaType: 'image' });
  assert.ok(tagged.score < base.score);
  assert.equal(emoji.score, base.score);
  assert.ok(dashed.score < base.score);
});

test('video and a new capability beat a changelog line, and text-only scores lower', async () => {
  const caption = 'I made the tab bar float, so the same nav can sit as a rounded card or run edge to edge.';
  const video = await evaluate({ text: caption, hasMedia: true, mediaType: 'video' });
  const image = await evaluate({ text: caption, hasMedia: true, mediaType: 'image' });
  const textOnly = await evaluate({ text: caption, hasMedia: false, mediaType: null });
  const changelog = await evaluate({ text: 'Updated the tab bar layout.', hasMedia: true, mediaType: 'image' });
  assert.ok(video.score > image.score);
  assert.ok(image.score > textOnly.score);
  assert.ok(image.score > changelog.score);
});

test('negative-feedback probability drags net expected value down', () => {
  // report is the heaviest published negative weight (−234).
  const safe = expectedValue({ like: 0.2, reply: 0.05, report: 0 });
  const risky = expectedValue({ like: 0.2, reply: 0.05, report: 0.01 });
  assert.ok(risky.net < safe.net);
  // A 1% predicted report should swamp a healthy like+reply upside.
  assert.ok(risky.net < 0);
});
