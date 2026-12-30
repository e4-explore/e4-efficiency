// Draft-mode helpers: tap-to-post GitHub issues, no X API.
// Pure formatters are exported for tests. GitHub calls take an injectable fetch.

export const DRAFT_LABEL = 'x-draft';
export const INTENT_BASE = 'https://x.com/intent/post?text=';

const X_API_HOST = /(^|\.)((api\.)?(twitter|x)\.com)$/i;

export function resolvePostMode({ batchPosts = false, mode = '', configMode = '' } = {}) {
  const raw = String(mode || configMode || '').trim().toLowerCase();
  if (raw === 'draft' || raw === 'auto') return raw;
  // Weekly batching defaults to tap-to-post drafts. Set mode: auto to keep
  // publishing through the X API on the Saturday run.
  if (batchPosts) return 'draft';
  return 'auto';
}

export function encodeIntentUrl(text) {
  return `${INTENT_BASE}${encodeURIComponent(String(text ?? ''))}`;
}

export function isXApiUrl(url) {
  try {
    const host = new URL(String(url)).hostname;
    return X_API_HOST.test(host);
  } catch {
    return false;
  }
}

export function cleanChangeTitle(raw) {
  return String(raw || '')
    .split('\n')[0]
    .replace(/\[skip post\]/ig, '')
    .replace(/\(#\d+\)/g, '')
    .replace(/#\d+\b/g, '')
    .replace(/^(feat|fix|fixes|chore|docs|refactor|perf|style|test|ci|build)(\(.+\))?!?:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const PAGE_LABEL = /^(about|home|editor|work|play)$/i;

export function titleToCasualFragment(raw) {
  let title = cleanChangeTitle(raw) || 'visible change';
  const labeled = title.match(/^([^:]{2,40}):\s+(.+)$/);
  if (labeled) {
    const place = labeled[1].trim();
    let rest = labeled[2].trim()
      .replace(/\binteractive\b/ig, '')
      .replace(/\breplaces the photo\b/ig, '')
      .replace(/\s+/g, ' ')
      .trim();
    title = PAGE_LABEL.test(place)
      ? `${rest} for the ${place.toLowerCase()} section`
      : rest;
  }
  title = title
    .replace(/,?\s*and the site becomes\b/ig, '. also renamed to')
    .replace(/\bthe site becomes\b/ig, 'renamed to')
    .replace(/\s+,/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (title && title === title.toUpperCase()) title = title.toLowerCase();
  else if (/^[A-Z][a-z]/.test(title)) title = title.charAt(0).toLowerCase() + title.slice(1);
  const words = title.split(/\s+/).filter(Boolean);
  if (words.length > 12) {
    const clause = title.split(/,| and /)[0].trim();
    const clauseWords = clause.split(/\s+/).filter(Boolean);
    title = clauseWords.length >= 2 && clauseWords.length <= 12 ? clause : words.slice(0, 12).join(' ');
  }
  return title.replace(/[.]+$/, '');
}

export function titleToPlainSentence(raw) {
  return titleToCasualFragment(raw);
}

export function templateDraftPost({ message = '', prTitle = '' } = {}) {
  const text = titleToCasualFragment(prTitle || message);
  return text.length <= 280 ? text : `${text.slice(0, 277).trim()}...`;
}

export function templateAttachNote({ message = '', prTitle = '', prBody = '', files = [] } = {}) {
  const subject = titleToCasualFragment(prTitle || message) || 'the change';
  const text = `${subject}\n${prBody || ''}`;
  const interaction = /\b(drag|drop|snap|resize|reorder|expand|hover|slide|spin|tap|recommend)\b/i.test(text);
  const phrase = subject.charAt(0).toLowerCase() + subject.slice(1);
  if (interaction) {
    return `Short screen recording of ${phrase}.`;
  }
  const ui = (Array.isArray(files) ? files : [])
    .map((f) => String(f.filename || f || ''))
    .find((p) => /\.(tsx|jsx|vue|svelte|css|html)$/i.test(p) || /(^|\/)(components|app|pages|src\/ui)\//i.test(p));
  return ui
    ? `Screenshot of the updated screen for ${phrase}.`
    : `Screenshot or short screen recording of ${phrase}.`;
}

export function draftIssueTitle(postText) {
  const line = String(postText || '').split('\n').find((l) => l.trim()) || 'weekly pick';
  const clipped = line.length > 72 ? `${line.slice(0, 69).trim()}...` : line.trim();
  return `X draft: ${clipped}`;
}

export function shaMarker(sha) {
  return `<!-- x-draft sha:${String(sha || '').trim()} -->`;
}

export function parseShaMarker(body) {
  const match = String(body || '').match(/<!--\s*x-draft sha:([0-9a-f]{7,40})\s*-->/i);
  return match ? match[1] : '';
}

export function draftedShasFromHistory(history) {
  const shas = new Set();
  for (const row of Array.isArray(history) ? history : []) {
    if (row && row.sha) shas.add(String(row.sha));
  }
  return shas;
}

export function draftedShasFromIssues(issues) {
  const shas = new Set();
  for (const issue of Array.isArray(issues) ? issues : []) {
    const sha = parseShaMarker(issue?.body) || '';
    if (sha) shas.add(sha);
  }
  return shas;
}

export function latestPick({ history = [], issues = [] } = {}) {
  const rows = [];
  for (const row of Array.isArray(history) ? history : []) {
    if (!row || !row.sha) continue;
    rows.push({ sha: row.sha, at: row.posted_at || row.drafted_at || '' });
  }
  for (const issue of Array.isArray(issues) ? issues : []) {
    const sha = parseShaMarker(issue?.body);
    if (!sha) continue;
    rows.push({ sha, at: issue.created_at || issue.updated_at || '' });
  }
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return rows[0] || null;
}

export function buildDraftIssueBody({
  postText,
  attachNote,
  repo,
  sha,
  serverUrl = 'https://github.com',
  pr = null,
  commitMessage = '',
  geminiFallback = false,
  dryRun = false,
} = {}) {
  const text = String(postText || '').trim();
  const intent = encodeIntentUrl(text);
  const commitUrl = sha ? `${serverUrl}/${repo}/commit/${sha}` : '';
  const prLine = pr?.number
    ? `- PR: [#${pr.number} ${pr.title || ''}](${pr.html_url || `${serverUrl}/${repo}/pull/${pr.number}`})`.trim()
    : (pr?.title ? `- PR: ${pr.title}` : '- PR: none linked');
  const fallbackNote = geminiFallback
    ? '\n**Draft source:** GEMINI_API_KEY was missing, so this draft used a simple template instead of the Gemini writer.\n'
    : '';
  const dryNote = dryRun ? '\n**Dry run:** this issue was not created.\n' : '';

  return [
    shaMarker(sha),
    '',
    'Tap the link, attach the media named below, then post. Nothing was sent through the X API.',
    fallbackNote.trimEnd(),
    dryNote.trimEnd(),
    '',
    '## Post',
    '',
    text,
    '',
    `**Characters:** ${text.length} / 280`,
    '',
    '## Tap to post',
    '',
    `[Post on X](${intent})`,
    '',
    intent,
    '',
    '## Attach',
    '',
    String(attachNote || 'Screenshot or short screen recording of the change.').trim(),
    '',
    '## About',
    '',
    `- Repo: ${repo || '(unknown)'}`,
    sha ? `- Merge: [${sha.slice(0, 7)}](${commitUrl})` : '- Merge: (unknown)',
    commitMessage ? `- Commit: ${String(commitMessage).split('\n')[0]}` : '',
    prLine,
    '',
  ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n').trim() + '\n';
}

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'auto-post',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function ensureDraftLabel({
  fetchImpl = fetch,
  repo,
  token,
  label = DRAFT_LABEL,
} = {}) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/labels`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: label,
      color: '1d9bf0',
      description: 'Tap-to-post X draft. Nothing is published through the X API.',
    }),
  });
  if (res.ok || res.status === 422) return;
  const body = await res.text().catch(() => '');
  throw new Error(`Could not create label ${label}: ${res.status} ${body}`);
}

export async function listDraftIssues({
  fetchImpl = fetch,
  repo,
  token,
  label = DRAFT_LABEL,
} = {}) {
  const issues = [];
  for (let page = 1; page <= 5; page++) {
    const url = `https://api.github.com/repos/${repo}/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&page=${page}`;
    const res = await fetchImpl(url, { headers: ghHeaders(token) });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Could not list ${label} issues: ${res.status} ${body}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || !batch.length) break;
    issues.push(...batch.filter((item) => item && !item.pull_request));
    if (batch.length < 100) break;
  }
  return issues;
}

export async function createDraftIssue({
  fetchImpl = fetch,
  repo,
  token,
  title,
  body,
  label = DRAFT_LABEL,
} = {}) {
  await ensureDraftLabel({ fetchImpl, repo, token, label });
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, body, labels: [label] }),
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Could not create draft issue: ${res.status} ${errBody}`);
  }
  return res.json();
}
