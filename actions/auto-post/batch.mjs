// Weekly batch picker. Looks at merges since the last post and keeps the
// single most marketable change. Pure ranking helpers are exported for tests.

const SKIP_WORDS = /\b(fix|fixes|fixed|bugfix|refactor|refactors|refactored|chore|chores|docs?|documentation|ci|deps?|bump|internal|readme|lint)\b/i;
const CONVENTIONAL_FEAT = /^(feat|feature)(\(.+\))?!?:/i;
const REDESIGN = /\b(redesign(?:ed)?|restyle[sd]?|dark mode|typography|rebrand(?:ed)?|renamed the site|site becomes|becomes [a-z]+)\b/i;
const POLISH = /\b(polish|padding|spacing|align(?:ment)?|contrast|tweak|nudge|tighter|sharper|lighter)\b/i;
const CAPABILITY = /\b(interactive|3d objects?|recommend(?:s|ed|ation|ations)?|replac(?:e|es|ed)|sit or lie|records? go in and out|new (?:page|screen|flow|object|player))\b/i;
const INTERACTION = /\b(drag|drop|snap|resize|reorder|expand|hover|slide|slides|spin|spins|tap|tapping|recommend|sit|lie)\b/i;
const RENAME = /\b(site becomes|now called|renamed|rebrand(?:ed)?)\b/i;
const UI_EXT = /\.(tsx|jsx|vue|svelte|css|scss|html)$/i;
const UI_DIR = /(^|\/)(components|app|pages|src\/ui|ui|screens|views|stories)\//i;

export function daysSince(iso, now = new Date()) {
  if (!iso) return Infinity;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return Infinity;
  return (now.getTime() - then) / 86_400_000;
}

export function isUiPath(filename) {
  const p = String(filename || '').replace(/\\/g, '/');
  if (!p) return false;
  if (UI_EXT.test(p)) return true;
  if (/(^|\/)api\//i.test(p)) return false;
  if (UI_DIR.test(p) && /\.(ts|js|mjs|cjs)$/i.test(p)) return true;
  return false;
}

function fileStats(files) {
  const list = Array.isArray(files) ? files : [];
  let additions = 0;
  let deletions = 0;
  let uiFiles = 0;
  for (const file of list) {
    const name = String(file?.filename || file || '');
    additions += Number(file?.additions) || 0;
    deletions += Number(file?.deletions) || 0;
    if (isUiPath(name)) uiFiles += 1;
  }
  return { additions, deletions, diffSize: additions + deletions, uiFiles, fileCount: list.length };
}

function subjectOf(candidate) {
  return String(candidate?.prTitle || candidate?.message || '').split('\n')[0]
    .replace(/\[skip post\]/ig, '')
    .replace(/\(#\d+\)/g, '')
    .trim();
}

export function rankChange(candidate = {}) {
  const subject = subjectOf(candidate);
  const body = String(candidate.prBody || candidate.body || '');
  const stats = fileStats(candidate.files);
  const ui = stats.uiFiles > 0;
  const visual = ui;
  const text = `${subject}\n${body}`;
  const interaction = INTERACTION.test(text);
  const demo = interaction && ui ? 2 : visual ? 1 : 0;
  const skipTitle = SKIP_WORDS.test(subject);
  const conventionalFeat = CONVENTIONAL_FEAT.test(subject);
  const redesign = REDESIGN.test(text);
  const polish = POLISH.test(subject);
  const capability = CAPABILITY.test(subject) || (CAPABILITY.test(body) && largeUiHint(stats));
  const rename = RENAME.test(subject);
  const largeUi = ui && (stats.diffSize >= 180 || stats.uiFiles >= 4);
  function largeUiHint(s) { return s.uiFiles >= 4 || s.diffSize >= 180; }
  const market = rename ? 3 : capability ? 2 : rankSafeMarket(polish);

  let rank = 0;
  let reason = 'no visitor-facing UI change';

  if (!ui && skipTitle) {
    rank = 0;
    reason = 'skip word in the title and no UI files';
  } else if (!ui) {
    rank = 0;
    reason = 'no files under UI paths';
  } else if (skipTitle) {
    rank = 0;
    reason = 'title looks like a fix, refactor, docs, or chore';
  } else if (conventionalFeat || (ui && capability && (largeUi || interaction || rename))) {
    rank = 3;
    reason = conventionalFeat
      ? 'conventional feature title with UI files'
      : rename
        ? 'visitor-facing rename or rebrand with UI files'
        : `new visitor-facing capability (${stats.uiFiles} UI files, ${stats.diffSize} lines)`;
  } else if ((redesign || rename) && ui) {
    rank = 2;
    reason = 'visible redesign or rename with UI files';
  } else if (ui) {
    rank = 1;
    reason = polish ? 'noticeable UI polish' : 'small UI change';
  }

  return {
    rank,
    demo,
    visual,
    launched: rank === 3,
    reason,
    market: rank === 0 ? 0 : market,
    uiFiles: stats.uiFiles,
    diffSize: stats.diffSize,
  };
}

function rankSafeMarket(polish) {
  return polish ? 0 : 1;
}

export function applyLlmRanks(candidates, llmRanks) {
  const bySha = new Map();
  for (const row of Array.isArray(llmRanks) ? llmRanks : []) {
    if (!row || !row.sha) continue;
    bySha.set(String(row.sha), row);
    bySha.set(String(row.sha).slice(0, 7), row);
  }
  return (Array.isArray(candidates) ? candidates : []).map((candidate) => {
    const llm = bySha.get(candidate.sha) || bySha.get(String(candidate.sha || '').slice(0, 7));
    const fallback = rankChange(candidate);
    if (!llm) return { ...candidate, ...fallback, rankSource: 'heuristic' };
    const rank = Math.max(0, Math.min(3, Number(llm.rank)));
    const demo = Math.max(0, Math.min(2, Number(llm.demo)));
    const market = Number.isFinite(Number(llm.market)) ? Number(llm.market) : fallback.market;
    return {
      ...candidate,
      ...fallback,
      rank: Number.isFinite(rank) ? rank : fallback.rank,
      demo: Number.isFinite(demo) ? demo : fallback.demo,
      market,
      launched: (Number.isFinite(rank) ? rank : fallback.rank) === 3,
      reason: String(llm.reason || fallback.reason),
      rankSource: 'llm',
    };
  });
}

export function buildRankPrompt(candidates) {
  const rows = (Array.isArray(candidates) ? candidates : []).map((c) => ({
    sha: c.sha,
    title: subjectOf(c),
    body: String(c.prBody || '').slice(0, 700),
    files: (c.files || []).slice(0, 20).map((f) => f.filename || f),
    additions: fileStats(c.files).additions,
    deletions: fileStats(c.files).deletions,
  }));
  return `Rank each merge for a weekly product post. Use this rubric:
- 3: new capability a visitor can see or do
- 2: visible redesign
- 1: noticeable polish
- 0: fix, refactor, docs, chore, or internal change

Also score demo from 0 to 2: 2 if a short clip would show an interaction, 1 if a screenshot would show it, 0 if there is nothing to show.
Score market from 0 to 3: 3 for a rename or rebrand a visitor would notice, 2 for a new capability, 1 for ordinary visible work, 0 for polish.

Do not rank from a single keyword. Read the PR title, body, and changed files. A title that says "fixes" can still be a 0 even if it mentions a product noun. A size tweak is polish, not a launch. An A/B test writeup is not automatically 0.

Return ONLY JSON:
{ "ranks": [ { "sha": string, "rank": 0|1|2|3, "demo": 0|1|2, "market": 0|1|2|3, "reason": string } ] }

CANDIDATES:
${JSON.stringify(rows, null, 2)}`;
}

export function pickBatchCandidate(candidates, { lastPostedAt, now = new Date(), minGapDays = 5 } = {}) {
  const ranked = (Array.isArray(candidates) ? candidates : []).map((c, index) => ({
    ...c,
    index,
    ...(c.rankSource ? {} : rankChange(c)),
  }));
  ranked.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    if ((b.market || 0) !== (a.market || 0)) return (b.market || 0) - (a.market || 0);
    if (b.demo !== a.demo) return b.demo - a.demo;
    return String(b.date || '').localeCompare(String(a.date || ''));
  });
  const best = ranked[0] || null;
  if (!best || best.rank <= 0) {
    return { pick: null, reason: 'nothing worth posting this week', ranked };
  }
  if (best.rank === 1 && !best.visual) {
    return { pick: null, reason: 'best change is polish with nothing to show', ranked };
  }
  const gap = daysSince(lastPostedAt, now);
  if (gap < minGapDays && !best.launched) {
    return { pick: null, reason: `last post was ${gap.toFixed(1)} days ago`, ranked };
  }
  return { pick: best, reason: '', ranked };
}
