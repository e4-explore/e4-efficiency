// Deterministic feature extraction from a post's text. Pure, dependency-free,
// and unit-tested — no network, no LLM. Everything here is something we can read
// straight off the string; the fuzzy semantic judgments (is the hook good, is
// this reply-bait, is it risky) live in the LLM predictor, not here.

const URL_RE = /\bhttps?:\/\/[^\s]+/gi;
// A hashtag: # followed by a letter then word chars. Excludes a bare "#" and
// "#1" style numbering, which aren't topical tags.
const HASHTAG_RE = /(^|\s)#[A-Za-z]\w*/g;
// An @mention: @ followed by a handle. Excludes an email's "@" (preceded by a
// word char).
const MENTION_RE = /(^|\s)@\w{1,15}/g;
// Emoji: broad coverage of the pictographic ranges. Not exhaustive, but enough
// to catch emoji spam.
const EMOJI_RE = /\p{Extended_Pictographic}/gu;

const countMatches = (text, re) => {
  const m = text.match(re);
  return m ? m.length : 0;
};

// Fraction of the LETTERS in the text that are uppercase — a proxy for
// SHOUTING. Ignores non-letters so numbers/punctuation don't skew it.
function capsRatio(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length < 8) return 0; // too short to judge; "OK"/"API" aren't shouting.
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length;
}

// Generic engagement bait: a vague ask that farms replies without giving the
// reader anything specific to answer. Distinct from one easy, specific prompt.
const GENERIC_BAIT_RE =
  /\b(what do you think|thoughts\??|agree\??|am i wrong|change my mind|who else|retweet if|like if|comment below|sound off|drop a (?:reply|comment|like)|reply below|tell me below)\b/i;

// "comment GUIDE and I'll DM you" / "reply YES for the prompt" lead-magnet bait.
const DM_BAIT_RE =
  /\b(?:comment|reply|drop)\s+["'“]?[A-Za-z0-9_]{1,24}["'”]?\s+(?:and|&)\s+(?:i(?:['’]ll| will)\s+)?(?:dm|send|message)\b|\b(?:comment|reply)\s+["'“]?[A-Za-z0-9_]{1,24}["'”]?\s+(?:for|to get)\b|\bi(?:['’]ll| will)\s+dm\s+you\b|\bdm\s+me\s+(?:for|the|your)\b/i;

function questionCount(text) {
  return (text.match(/\?/g) || []).length;
}

function dmLeadMagnet(text) {
  return DM_BAIT_RE.test(text);
}

function genericEngagementBait(text) {
  if (dmLeadMagnet(text)) return false;
  if (GENERIC_BAIT_RE.test(text)) return true;
  // A bare "thoughts?" / "agree?" with no concrete noun is bait even without
  // the longer farm phrases above.
  return /^(?:thoughts|agree|opinions)\s*\?$/i.test(text.trim());
}

// One natural, easy-to-answer specific question — not generic bait, not a DM
// lead magnet, and not a stack of questions.
function specificReplyPrompt(text) {
  if (dmLeadMagnet(text) || genericEngagementBait(text)) return false;
  if (questionCount(text) !== 1) return false;
  // Needs a concrete handle the reader can answer in a few words: a which/what/
  // how-many/did-you ask tied to a noun, number, or named choice.
  const specificAsk =
    /\b(?:which|what|who|where|when|how many|how long|did you|do you|have you|would you)\b[^?]{2,80}\?/i.test(text);
  const hasConcrete =
    /\d/.test(text) ||
    /\b(?:layout|version|step|screen|flow|prompt|number|before|after|first|slowest|fastest)\b/i.test(text);
  return specificAsk && hasConcrete;
}

// Real tension: an unflattering number, a costly before/after, or a specific
// friction a stranger would argue with or save. Not a dunk, not bait.
function genuineTension(text) {
  if (dmLeadMagnet(text) || genericEngagementBait(text)) return false;
  const unflattering =
    /\b(?:0|zero|nobody|no one|failed|broke|broken|worse|slower|stuck|only \d+)\b/i.test(text) ||
    /\b\d+\s*(?:%|percent|minutes?|hours?|days?|bugs?|errors?|retries)\b/i.test(text);
  const costlyBeforeAfter =
    /\b(?:from|was|took)\b.{0,40}\b(?:to|now)\b/i.test(text) && /\d/.test(text);
  return unflattering || costlyBeforeAfter;
}

// Does the post invite a reply at all? Kept for callers that only need the
// coarse flag. Scoring uses the finer bait / specific-prompt split below.
function invitesReply(text) {
  const hasQuestion = /\?\s*$/m.test(text) || /\?/.test(text);
  const asksOpinion =
    /\b(what do you think|thoughts|agree\??|am i wrong|change my mind|which (one|would)|how do you|what would you|drop a (?:reply|comment|like)|reply below|tell me|your (take|move|pick))\b/i.test(
      text,
    );
  return hasQuestion || asksOpinion || dmLeadMagnet(text);
}

// Line 1 opens on one concrete artifact: an exact prompt, a real number, or a
// before/after. Vague scene-setting does not count.
function openingArtifact(line) {
  const first = String(line || '').trim();
  if (!first) return false;
  const exactPrompt =
    /(?:^|[\s:])["“'][^"”']{8,}["”']/.test(first) ||
    /\b(?:prompt|system prompt)\s*[:=]/i.test(first) ||
    /`[^`]{6,}`/.test(first);
  const realNumber =
    /(?:^|[^\w])-?\d+(?:\.\d+)?(?:\s*(?:%|percent|x|ms|s|sec|secs|seconds?|mins?|minutes?|hours?|days?|k|m|px|kb|mb|fps))?\b/i.test(
      first,
    ) && /\d/.test(first);
  const beforeAfter =
    /\b(?:from|was|before)\b.{0,48}\b(?:to|now|after)\b/i.test(first) ||
    /\b\d+\s*(?:→|->|=>)\s*\d+\b/.test(first) ||
    /\b(?:cut|dropped|down|up)\b.{0,24}\b(?:from|to)\b.{0,16}\d/i.test(first);
  return exactPrompt || realNumber || beforeAfter;
}

// Short, punchy, comedic/observational text that can stand without media.
// Product captions and changelog lines do not qualify.
function punchyTextOnly(features) {
  if (features.hasMedia) return false;
  if (features.changelog) return false;
  if (features.length < 12 || features.length > 160) return false;
  if (features.lineCount > 3) return false;
  if (features.dmLeadMagnet || features.genericEngagementBait) return false;
  const humorTell =
    features.emoji > 0 ||
    /\.\.\.|…/.test(features.text) ||
    /\b(?:jk|lol|apparently|at this point|say less|vibecoding|hello+|helllo+)\b/i.test(features.text);
  const observational = features.wordCount <= 40;
  return humorTell && observational;
}

// The hook is what has to stop the scroll. We surface the first line/sentence so
// the LLM can judge it and so length rules can weight it.
function firstLine(text) {
  const line = text.split(/\n/).find((l) => l.trim().length) || '';
  return line.trim();
}

// Extract structured, deterministic features from a post.
//
// `input` may be a string, or an object { text, hasMedia, mediaType,
// hasLinkInReply }. hasMedia/mediaType describe attachments the scorer can't see
// in the text; hasLinkInReply tells us a link lives in a reply (not penalized)
// rather than the body (penalized).
export function extractFeatures(input) {
  const post = typeof input === 'string' ? { text: input } : { ...input };
  const text = String(post.text ?? '');
  const trimmed = text.trim();

  const links = trimmed.match(URL_RE) || [];
  const hashtags = countMatches(trimmed, HASHTAG_RE);
  const mentions = countMatches(trimmed, MENTION_RE);
  const emoji = countMatches(trimmed, EMOJI_RE);
  const lines = trimmed.split(/\n/).map((l) => l.trim()).filter(Boolean);

  const features = {
    text: trimmed,
    length: trimmed.length,
    wordCount: trimmed ? trimmed.split(/\s+/).length : 0,
    lineCount: lines.length,
    firstLine: firstLine(trimmed),

    linkCount: links.length,
    hasBodyLink: links.length > 0,
    hasLinkInReply: Boolean(post.hasLinkInReply),

    hashtags,
    mentions,
    emoji,

    capsRatio: capsRatio(trimmed),
    // Runs of !!! or ??? or a mix — a low-quality punctuation tell.
    hasPunctuationSpam: /[!?]{3,}/.test(trimmed),
    exclamations: countMatches(trimmed, /!/g),

    invitesReply: invitesReply(trimmed),
    dmLeadMagnet: dmLeadMagnet(trimmed),
    genericEngagementBait: genericEngagementBait(trimmed),
    specificReplyPrompt: specificReplyPrompt(trimmed),
    genuineTension: genuineTension(trimmed),
    openingArtifact: openingArtifact(firstLine(trimmed)),
    hasEmDash: /[—–]/.test(trimmed),
    changelog: /\b(updated|refactored|we've improved|we improved|bumped)\b/i.test(trimmed) || /^(Added|Fixed|Updated|Renamed|Improved|Introduced)\b/.test(trimmed),
    newCapability: /\b(now|can|snap|drag|resize|made|built|launch)\b/i.test(trimmed) && !/\b(renamed|updated|refactored)\b/i.test(trimmed),
    specificStatement: trimmed.length >= 12 && !invitesReply(trimmed) && countMatches(trimmed, HASHTAG_RE) === 0 && !/[—–]/.test(trimmed),
    // A leading number or an obvious list opener reads as scannable/thread-y.
    looksLikeList: /(^|\n)\s*(\d+[.)]|[-•])\s/.test(trimmed) || /\b\d+\s+(ways|things|reasons|lessons|tips)\b/i.test(trimmed),

    hasMedia: Boolean(post.hasMedia),
    mediaType: post.mediaType || (post.hasMedia ? 'image' : null),
  };
  features.punchyTextOnly = punchyTextOnly(features);
  return features;
}
