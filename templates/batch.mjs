// Weekly batch picker. Looks at merges since the last post and keeps the
// single most marketable change. Pure ranking helpers are exported for tests.

const ZERO = /\b(fix|fixed|bugfix|refactor|docs?|chore|test|ci|deps?|bump|internal|readme|lint)\b/i;
const CAPABILITY = /\b(feat|feature|launch|ship|add(?:ed)?|new|snap|drag|drop|resize|record|export|import|search|filter)\b/i;
const REDESIGN = /\b(redesign|theme|layout|visual|float|dark mode|typography|restyle)\b/i;
const POLISH = /\b(polish|padding|spacing|align|contrast|hover|focus|tweak|nudge)\b/i;
const INTERACTION = /\b(drag|drop|snap|resize|reorder|expand|tab|hover|toggle|switch)\b/i;

export function daysSince(iso, now = new Date()) {
  if (!iso) return Infinity;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return Infinity;
  return (now.getTime() - then) / 86_400_000;
}

export function rankChange({ message = '', files = [] } = {}) {
  const subject = String(message || '').split('\n')[0];
  const paths = (Array.isArray(files) ? files : []).map((f) => String(f.filename || f || ''));
  const ui = paths.some((p) => /\.(tsx?|jsx?|vue|svelte|css|scss|html)$/i.test(p) || /(^|\/)(src|app|pages|components|stories)\//i.test(p));
  const visual = ui;
  const demo = INTERACTION.test(subject) ? 2 : visual ? 1 : 0;

  let rank = 0;
  if (ZERO.test(subject) && !CAPABILITY.test(subject)) rank = 0;
  else if (CAPABILITY.test(subject) && ui) rank = 3;
  else if (REDESIGN.test(subject) && ui) rank = 2;
  else if ((POLISH.test(subject) || ui) && ui) rank = 1;
  else rank = 0;

  return { rank, demo, visual, launched: rank === 3 };
}

export function pickBatchCandidate(candidates, { lastPostedAt, now = new Date(), minGapDays = 5 } = {}) {
  const ranked = (Array.isArray(candidates) ? candidates : []).map((c, index) => ({
    ...c,
    index,
    ...rankChange(c),
  }));
  ranked.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    if (b.demo !== a.demo) return b.demo - a.demo;
    return String(b.date || '').localeCompare(String(a.date || ''));
  });
  const best = ranked[0] || null;
  if (!best || best.rank <= 0) {
    return { pick: null, reason: 'nothing worth posting this week' };
  }
  if (best.rank === 1 && !best.visual) {
    return { pick: null, reason: 'best change is polish with nothing to show' };
  }
  const gap = daysSince(lastPostedAt, now);
  if (gap < minGapDays && !best.launched) {
    return { pick: null, reason: `last post was ${gap.toFixed(1)} days ago` };
  }
  return { pick: best, reason: '' };
}
