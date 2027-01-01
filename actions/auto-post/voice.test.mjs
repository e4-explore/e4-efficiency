// node --test actions/auto-post/voice.test.mjs
// Covers the AI-writing-tell guards: lintVoice() flags them and stripAiTells()
// mechanically removes the safe ones (fake lead-ins, filler intensifiers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVoice, lintVoice, stripAiTells } from './post.mjs';
import { readFileSync } from 'node:fs';

const rules = (t) => lintVoice(t).map((v) => v.rule);

// ---- lintVoice flags each tell ----

test('flags the "it\'s not X, it\'s Y" reversal', () => {
  assert.ok(rules("This isn't a workflow, it's a mindset.").includes('reversal'));
  assert.ok(rules("It's not about the tools, it's about judgment.").includes('reversal'));
  // A plain sentence that happens to contain a comma + it's is fine.
  assert.ok(!rules('bets now load instantly and the odds refresh live').includes('reversal'));
});

test('flags a rhetorical question answered in the same breath', () => {
  assert.ok(rules('The result? Not what I expected.').includes('rhetorical-qa'));
  assert.ok(rules('Bets load instantly. The best part? It is free.').includes('rhetorical-qa'));
  // A trailing question is not this rhetorical-qa pattern; lintVoice flags it
  // separately as `question` because auto-posts stay statements.
  assert.ok(!rules('rebuilt the settings page. what setting do you change first?').includes('rhetorical-qa'));
});

test('flags a three-word stack of one-word sentences', () => {
  assert.ok(rules('Simple. Clean. Powerful.').includes('three-word-stack'));
  assert.ok(!rules('the dashboard is simple and clean now').includes('three-word-stack'));
});

test('flags fake lead-ins', () => {
  assert.ok(rules("Here's the thing: onboarding was slow.").includes('fake-lead-in'));
  assert.ok(rules("Let's be honest, nobody read the docs.").includes('fake-lead-in'));
  assert.ok(!rules('onboarding is now a single screen').includes('fake-lead-in'));
});

test('flags filler intensifiers', () => {
  assert.ok(rules('I genuinely think this is a really powerful shift.').includes('filler'));
  assert.ok(rules('this actually ships today').includes('filler'));
  assert.ok(!rules('this ships today with live odds').includes('filler'));
});

// ---- stripAiTells removes the safe ones (before -> after) ----

test('strips a fake lead-in and re-capitalizes the new opener', () => {
  assert.equal(
    stripAiTells("Here's the thing: onboarding was slow, so it's one screen now."),
    'Onboarding was slow, so it\'s one screen now.',
  );
});

test('strips mid-sentence filler intensifiers without mangling the sentence', () => {
  assert.equal(
    stripAiTells('I genuinely think this is a really powerful shift.'),
    'I think this is a powerful shift.',
  );
  assert.equal(stripAiTells('the odds actually refresh live now'), 'the odds refresh live now');
});

test('leaves a clean post untouched', () => {
  const clean = 'live odds now refresh every 30s with no page reload';
  assert.equal(stripAiTells(clean), clean);
  assert.equal(lintVoice(clean).length, 0);
});

test('short lowercase fragments are on voice', () => {
  assert.equal(lintVoice('3D head for the about section').length, 0);
  assert.equal(lintVoice('3d head for the about section').length, 0);
  assert.equal(lintVoice('renamed to burrow').length, 0);
  assert.equal(lintVoice('book recs with a note. also renamed mystack to burrow').length, 0);
  assert.ok(lintVoice('Renamed the site to burrow').some((v) => v.rule === 'changelog-opener'));
});

test('Ethan voice examples pass lint, including one reaction emoji and ellipses', () => {
  const examples = [
    'real 2007 vibes coming in. Top 8 ranking. / At this point I am just recreating myspace, but with more flexibility 😂',
    'good bye panels.... you were always in the way. Hellloooo inline editing',
    "vibecoding my webflow site so I don't have to pay them 😅",
    'custom cursors. Say less 👻',
    'bye mystack... hello burrow 👋\n\nyou can drop movie and book recs there now with your name and a note on why. no bad recommendations please. jk send them all',
    "Regular headshot wasn't enough apparently... made a 3D head for my about section.\n\nit spins until you hover or tap, then it turns and looks at you 👀",
  ];
  for (const text of examples) {
    assert.equal(lintVoice(text).length, 0, `${text} -> ${JSON.stringify(lintVoice(text))}`);
    assert.equal(stripAiTells(text), text);
  }
  assert.ok(rules('custom cursors 👻👀').includes('emoji'));
  assert.ok(rules('shipped it 🚀').includes('emoji'));
  assert.ok(rules('We renamed the button').includes('corporate-we'));
  assert.ok(rules('Excited to announce the new head').includes('launch-hype'));
});

test('flags any hashtag and any question', () => {
  assert.ok(rules('tab bar can float now #design').includes('hashtags'));
  assert.ok(rules('tab bar can float now. which layout do you use?').includes('question'));
  assert.ok(!rules('tab bar can float now, so the same nav works as a card').includes('hashtags'));
});

test('flags comment-and-DM lead magnets without relaxing the statement voice', () => {
  assert.ok(rules("tab bar can float now. comment GUIDE and I'll DM you.").includes('dm-bait'));
  assert.ok(!rules('tab bar can float now, so the same nav works as a card').includes('dm-bait'));
  assert.ok(rules('tab bar can float now. which layout do you use?').includes('question'));
});

test('after stripAiTells, the removed tells no longer lint', () => {
  const before = "Here's the thing: this is a really big change.";
  const after = stripAiTells(before);
  const r = rules(after);
  assert.ok(!r.includes('fake-lead-in'));
  assert.ok(!r.includes('filler'));
});

test('synced voice rules add to, and do not replace, the existing project-post rules', () => {
  for (const includeCommitLink of [false, true]) {
    const voice = buildVoice(includeCommitLink);
    for (const text of [
      'Skip introductions about yourself',
      'something specific Ethan actually made or did',
      'Default to sentence case',
      'Do NOT write like AI, a company, or a launch:',
      'No exclamation marks. No hashtags.',
      'Keep it a statement:',
      includeCommitLink ? 'Under 240 characters' : 'Under 280 characters',
    ]) assert.ok(voice.includes(text), text);
  }
  assert.equal(lintVoice('Spent the afternoon moving one button. My cursor is very qualified now').length, 0);
  assert.equal(lintVoice('spent the afternoon moving one button').length, 0);
});

test('bundled and vendored poster copies are identical and point to the source of truth', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.equal(read('./post.mjs'), read('../../templates/post.mjs'));
  assert.ok(read('./post.mjs').includes('e4-explore/hq marketing/x-voice-guide.md'));
});

test('synced voice rules prevent invented personal specifics and repeated phrases', () => {
  for (const includeCommitLink of [false, true]) {
    const voice = buildVoice(includeCommitLink);
    assert.ok(voice.includes('Never invent personal specifics, tools, workflows, or features.'));
    assert.ok(voice.includes('use a general observation instead.'));
    assert.ok(voice.includes('Check recent posts and avoid reusing their distinctive phrases.'));
  }
  const source = readFileSync(new URL('./post.mjs', import.meta.url), 'utf8');
  const rubric = source.split('const RUBRIC = ')[1].split('`.trim();')[0];
  assert.ok(rubric.includes('Never invent personal specifics, tools, workflows, or features.'));
  assert.ok(rubric.includes('Avoid reusing distinctive phrases from recent posts.'));
});
