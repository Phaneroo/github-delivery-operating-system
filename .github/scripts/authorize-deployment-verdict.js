'use strict';

// Pure verdict-computation logic for authorize-deployment.yml, extracted out
// of the inline actions/github-script step so it can be unit tested directly
// (see test/authorize-deployment-verdict.test.js) instead of only verified
// by hand whenever it changes. Has no dependency on the `github`/`context`
// globals actions/github-script injects — everything it needs is passed in.

// ---------------------------------------------------------------------------
// Shared verdict matching. Every approve/decline keyword list in Delivery OS
// goes through phraseRegex/matchVerdict, so the rules can't drift between
// the release gate below and the rolling QA issue (qa-rollup-approval.yml):
//   - a phrase must START the comment (anything may follow) and end on a
//     word boundary: "ok" doesn't match "okay", "reject" not "rejection"
//   - whitespace between words is flexible ("not  approved")
//   - decline is checked BEFORE approve, so "not approved" / "not ok" can
//     never be read as "approved" / "ok"
// The lists differ per gate on purpose: the release gate keeps its original,
// stricter vocabulary; the rolling QA issue accepts a wider, friendlier one.
// ---------------------------------------------------------------------------

/**
 * @param {string[]} phrases
 * @returns {RegExp} matches when a comment starts with any of the phrases
 */
// Same helper as auto-qa-request.js's escapeRegExp; duplicated (one line)
// so authorize-deployment only ever needs its own script installed.
function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phraseRegex(phrases) {
  const alternatives = phrases
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((p) => escapeRegExp(p.trim()).replace(/\s+/g, '\\s+'));
  return new RegExp(`^(?:${alternatives.join('|')})\\b`, 'i');
}

/**
 * For words too common to trust as a prefix ("Ok, I'll test these
 * tomorrow", "Tested #12 — login crashes"): they count only when they are
 * essentially the whole comment — the word plus optional punctuation,
 * symbols or emoji ("ok", "Tested!", "passed ✅").
 *
 * @param {string[]} phrases
 * @returns {RegExp}
 */
function wholeCommentRegex(phrases) {
  const alternatives = phrases.map((p) => escapeRegExp(p.trim()).replace(/\s+/g, '\\s+'));
  // Question marks and "no" emoji are excluded: "ok?" asks and "ok 👎" refuses.
  return new RegExp(`^(?:${alternatives.join('|')})(?:(?![?？؟❓❔⁉⁇❌👎🚫⛔✋🛑])[\\s\\p{P}\\p{S}\\p{Emoji_Modifier}\\uFE0F\\u200D])*$`, 'iu');
}

/**
 * @param {string} text - a comment body
 * @param {{ approve: RegExp, decline: RegExp, approveWhole?: RegExp,
 *   approveEmoji?: string[], declineEmoji?: string[] }} vocab
 * @returns {'approved' | 'declined' | null}
 */
function matchVerdict(text, vocab) {
  const t = (text || '').trim();
  const startsWithAny = (emojis) => (emojis || []).some((e) => t.startsWith(e));
  if (vocab.decline.test(t) || startsWithAny(vocab.declineEmoji)) return 'declined';
  if (vocab.approve.test(t) || (vocab.approveWhole && vocab.approveWhole.test(t)) || startsWithAny(vocab.approveEmoji)) return 'approved';
  return null;
}

// Release gate (authorize-deployment): original vocabulary, unchanged.
const RELEASE_DECLINE_PHRASES = ['declined', 'rejected', 'reject', 'not approved'];
const RELEASE_APPROVE_PHRASES = ['approved'];
// Too common to trust as a prefix ("Ok, I'll test tomorrow"): whole comment only.
const RELEASE_APPROVE_WHOLE_COMMENT = ['ok', 'approve', 'go ahead'];
const RELEASE_QA_APPROVE_PHRASES = ['qa approved', 'approved', 'qa ok', 'looks good'];
// The release gate's QA approver can decline too (added 1.12.0): the same
// words as the release approver, plus the "qa"-prefixed forms.
const RELEASE_QA_DECLINE_PHRASES = ['qa declined', 'qa rejected', ...RELEASE_DECLINE_PHRASES];
const DECLINE_RE = phraseRegex(RELEASE_DECLINE_PHRASES);
const QA_DECLINE_RE = phraseRegex(RELEASE_QA_DECLINE_PHRASES);
// One login in BOTH approver variables (the usual single-maintainer setup)
// approves both sides with the same words, so the release words ("ok", "go
// ahead") lift their own QA decline too.
const eitherRegex = (a, b) => new RegExp(`${a.source}|${b.source}`, 'iu');
const RELEASE_WHOLE_RE = wholeCommentRegex(RELEASE_APPROVE_WHOLE_COMMENT);
const QA_OR_RELEASE_APPROVE_RE = eitherRegex(
  phraseRegex([...RELEASE_QA_APPROVE_PHRASES, ...RELEASE_APPROVE_PHRASES]),
  RELEASE_WHOLE_RE,
);
const APPROVE_RE = eitherRegex(phraseRegex(RELEASE_APPROVE_PHRASES), RELEASE_WHOLE_RE);
const QA_APPROVE_RE = phraseRegex(RELEASE_QA_APPROVE_PHRASES);

// Rolling QA issue (qa-rollup-approval): QA_APPROVER only. GitHub Actions
// can't trigger on emoji *reactions*, so an emoji must start a comment.
// Anything may follow these...
const ROLLING_QA_APPROVE_PHRASES = [
  'qa approved', 'approved', 'qa ok', 'looks good', 'lgtm', 'all good',
  'good to go', 'ship it',
];
// ...but these short, everyday words approve only as the whole comment.
const ROLLING_QA_APPROVE_WHOLE_COMMENT = ['ok', 'approve', 'tested', 'passed'];
const ROLLING_QA_DECLINE_PHRASES = [
  'not approved', 'declined', 'decline', 'rejected', 'reject', 'failed',
  'changes needed', 'needs work', 'not ok', 'blocked',
];
const ROLLING_QA_APPROVE_EMOJI = ['✅', '👍', '✔️', '✔'];
const ROLLING_QA_DECLINE_EMOJI = ['❌', '👎', '🚫'];
const ROLLING_QA_VOCAB = {
  approve: phraseRegex(ROLLING_QA_APPROVE_PHRASES),
  approveWhole: wholeCommentRegex(ROLLING_QA_APPROVE_WHOLE_COMMENT),
  decline: phraseRegex(ROLLING_QA_DECLINE_PHRASES),
  approveEmoji: ROLLING_QA_APPROVE_EMOJI,
  declineEmoji: ROLLING_QA_DECLINE_EMOJI,
};

/**
 * @param {string} text - a comment on the rolling QA issue
 * @returns {'approved' | 'declined' | null}
 */
function matchRollingQaVerdict(text) {
  return matchVerdict(text, ROLLING_QA_VOCAB);
}

/**
 * What the rolling QA issue should do in response to a QA approver's verdict.
 * Every verdict is handled as it arrives.
 *
 * Per-approver rule (same as the release gate): a decline is never overridden
 * by a different approver. `blockedBy` lists the OTHER QA approvers whose
 * latest verdict on this issue is a decline; while any exist, an approval is
 * refused ('blocked'). Only the person who declined lifts it, by approving.
 *
 * @param {{ state: 'open' | 'closed', verdict: 'approved' | 'declined',
 *   anotherRollingOpen: boolean, blockedBy?: string[] }} params
 * @returns {'close' | 'already-closed' | 'blocked' | 'ack-decline' | 'reopen-declined' | 'redirect'}
 */
function nextRollingQaAction({ state, verdict, anotherRollingOpen, blockedBy = [] }) {
  if (verdict === 'approved') {
    if (state !== 'open') return 'already-closed';
    return blockedBy.length ? 'blocked' : 'close';
  }
  if (state === 'open') return 'ack-decline';
  // Declined after it was approved: reopen it — unless a newer rolling issue
  // has already started, in which case the decline belongs over there.
  return anotherRollingOpen ? 'redirect' : 'reopen-declined';
}

// The rolling QA workflow announces every verdict it applies as
// "✅ **QA approved** by @login (...)" / "🔴 **QA declined** by @login (...)".
// Those bot comments are the log of who decided what, and they also cover the
// approver who ticked the Approved box (which leaves no comment of their own).
// Logins are letters, digits and hyphens, plus underscores on Enterprise
// Managed User accounts (user_shortcode).
const ROLLING_QA_LOG_RE = /^(?:✅|🔴) \*\*QA (approved|declined)\*\* by @([A-Za-z0-9_-]+)/;

/**
 * Each QA approver's latest recorded verdict on a rolling QA issue.
 *
 * @param {Array<{ user?: { login?: string | null, type?: string } | null, body?: string | null }>} comments
 *   Chronological (oldest first).
 * @returns {Map<string, 'approved' | 'declined'>} keyed by lowercased login
 */
function rollingQaVerdictLog(comments) {
  const latest = new Map();
  for (const c of comments || []) {
    const login = c.user && c.user.login;
    if (!login || !/\[bot\]$/.test(login)) continue; // only the workflow's own announcements
    const m = ROLLING_QA_LOG_RE.exec((c.body || '').trim());
    if (m) latest.set(m[2].toLowerCase(), m[1]);
  }
  return latest;
}

/**
 * The QA approvers, other than `actor`, whose latest verdict is a decline.
 * Only CURRENT approvers count: a decline from someone since removed from
 * QA_APPROVER can't be lifted (they're no longer allowed to comment), so it
 * must not block anyone.
 *
 * @param {Map<string, string>} log - from rollingQaVerdictLog
 * @param {string} actor
 * @param {string[] | null} [approvers] - the current QA approver logins; omit to skip the filter
 * @returns {string[]} lowercased logins
 */
function otherQaDecliners(log, actor, approvers = null) {
  const me = (actor || '').toLowerCase();
  const current = approvers && approvers.map((a) => a.toLowerCase());
  return [...log]
    .filter(([login, v]) => v === 'declined' && login !== me && (!current || current.includes(login)))
    .map(([login]) => login);
}

const normalize = (s) => (s || '').toLowerCase();

/**
 * RELEASE_APPROVER / QA_APPROVER may hold one login or a comma-separated
 * list. Trims, lowercases, drops empty entries and a leading "@".
 *
 * @param {string | null | undefined} value
 * @returns {string[]}
 */
function parseLogins(value) {
  return (value || '')
    .split(',')
    .map((s) => normalize(s.trim()).replace(/^@/, ''))
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Feature approvers (feature-approval.yml). FEATURE_APPROVER is its own
// variable (no fallback to RELEASE_APPROVER); these keep the parsing, the
// matching and the "not set" wording in one place for the workflow's jobs.
// ---------------------------------------------------------------------------

/**
 * Logins from FEATURE_APPROVER, as typed (case kept, for mentions).
 * @param {string | null | undefined} value
 * @returns {string[]}
 */
function parseApproverNames(value) {
  return (value || '').split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean);
}

/** Whether `login` is one of `names` (GitHub logins are case-insensitive). */
function isApproverLogin(names, login) {
  const l = normalize(login);
  return names.some((n) => normalize(n) === l);
}

/** "@a @b" for the names, leaving out `except` (e.g. the issue's author). */
function mentionList(names, except) {
  return names.filter((n) => normalize(n) !== normalize(except)).map((n) => '@' + n).join(' ');
}

// Present in every "not set" message; the workflow also looks for it in earlier
// comments, so it only ever warns once.
const FEATURE_APPROVER_UNSET = '`FEATURE_APPROVER` is not set';
const FEATURE_APPROVER_HOWTO =
  'Set it under Settings → Secrets and variables → Actions → Variables (a GitHub login, or a comma-separated list). It is separate from `RELEASE_APPROVER`.';

/** The warning for a repo with no FEATURE_APPROVER; `consequence` says what that means here. */
function featureApproverUnsetMessage(consequence) {
  return `⚠️ The repo variable ${FEATURE_APPROVER_UNSET}, ${consequence} ${FEATURE_APPROVER_HOWTO}`;
}

/**
 * Walks comments in chronological order and keeps the LATEST verdict from
 * EACH approver (keyed by lowercased login), separately for the release
 * approvers and the QA approvers, not one shared verdict. An approver can
 * change their own mind: their later verdict replaces their earlier one, so a
 * decline followed by that same person's approval (e.g. once fixes land) is
 * an approval.
 *
 * A decline is never overridden by a different approver, on either side:
 *   - 'declined' if ANY approver's latest verdict is 'declined'
 *   - otherwise 'approved' if at least one approver's latest verdict is 'approved'
 *   - otherwise null
 *
 * `qaApproved` is `qaVerdict === 'approved'`: a QA approver's approval counts
 * only while no QA approver's latest verdict is a decline.
 *
 * @param {Array<{ user?: { login?: string | null } | null, body?: string | null }>} comments
 *   Chronological (oldest first), matching the order github.paginate(listComments) returns.
 * @param {string} releaseApprover - one login or a comma-separated list
 * @param {string} qaApprover - one login or a comma-separated list
 * @returns {{ releaseVerdict: 'approved' | 'declined' | null,
 *   qaVerdict: 'approved' | 'declined' | null, qaApproved: boolean }}
 */
function computeVerdict(comments, releaseApprover, qaApprover) {
  const releaseLogins = parseLogins(releaseApprover);
  const qaLogins = parseLogins(qaApprover);
  const latestRelease = new Map();
  const latestQa = new Map();

  for (const comment of comments) {
    const login = normalize(comment.user && comment.user.login);
    const body = (comment.body || '').trim();

    if (releaseLogins.includes(login)) {
      const verdict = matchVerdict(body, { approve: APPROVE_RE, decline: DECLINE_RE });
      if (verdict) latestRelease.set(login, verdict);
    }

    if (qaLogins.includes(login)) {
      const approve = releaseLogins.includes(login) ? QA_OR_RELEASE_APPROVE_RE : QA_APPROVE_RE;
      const verdict = matchVerdict(body, { approve, decline: QA_DECLINE_RE });
      if (verdict) latestQa.set(login, verdict);
    }
  }

  const combine = (map) => {
    const verdicts = [...map.values()];
    if (verdicts.includes('declined')) return 'declined';
    if (verdicts.includes('approved')) return 'approved';
    return null;
  };
  const releaseVerdict = combine(latestRelease);
  const qaVerdict = combine(latestQa);

  return { releaseVerdict, qaVerdict, qaApproved: qaVerdict === 'approved' };
}

/**
 * What authorize-deployment should do for the current verdicts and the
 * release issue's live labels. Keeps the `declined` label truthful: a decline
 * from either the release approver or the QA approver applies it, and it is
 * lifted as soon as nobody's latest verdict is a decline, not only once the
 * release is fully authorized.
 *
 * @param {{ releaseVerdict: 'approved' | 'declined' | null,
 *   qaVerdict: 'approved' | 'declined' | null, declined: boolean, ready: boolean }} params
 *   declined/ready: the labels currently on the issue
 * @returns {'decline' | 'authorize' | 'clear-declined' | 'none'}
 */
function nextReleaseAction({ releaseVerdict, qaVerdict, declined, ready }) {
  if (releaseVerdict === 'declined' || qaVerdict === 'declined') return declined ? 'none' : 'decline';
  if (releaseVerdict === 'approved' && qaVerdict === 'approved' && !ready) return 'authorize';
  if (declined && (releaseVerdict || qaVerdict)) return 'clear-declined';
  return 'none';
}

// Footers auto-qa-request.js writes on what it files (buildAutoTaskBody /
// buildQaRequestBody). Matched here instead of imported so this workflow
// only ever needs its own script installed; test/authorize-deployment-
// verdict.test.js builds real bodies with auto-qa-request.js to catch drift.
const AUTO_QA_FOOTERS = [
  '*Auto-filed by Delivery OS (no issue was linked when this work reached main)*',
  '*Auto-filed by Delivery OS — origin: ',
];

/**
 * Once a release is authorized, the Tasks / QA Requests auto-qa-request
 * filed for work already on `main` are covered by that sign-off. Selects
 * those — and only those: never an issue a person (or the delivery-ops
 * skill's own tracking) filed, and never one filed after the release was
 * requested, since that work may not be in it.
 *
 * @param {Array<{ number: number, body: string, created_at: string,
 *   pull_request?: object }>} openIssues - open issues labeled delivery-ops-filed
 * @param {string} releaseRequestedAt - the production issue's created_at
 * @returns {number[]}
 */
function selectFilingsToCloseOnRelease(openIssues, releaseRequestedAt) {
  const cutoff = Date.parse(releaseRequestedAt);
  return (openIssues || [])
    .filter((issue) => !issue.pull_request)
    .filter((issue) => AUTO_QA_FOOTERS.some((f) => (issue.body || '').includes(f)))
    .filter((issue) => Date.parse(issue.created_at) <= cutoff)
    .map((issue) => issue.number);
}

/**
 * A filing made for a PR only belongs to a release once that PR has merged;
 * the workflow checks each PR this returns before closing its filings.
 *
 * @param {string} body - an auto-filed Task or QA Request body
 * @returns {number | null} the PR it was filed for, or null for a direct push
 */
function parseFilingPrNumber(body) {
  const match = (body || '').match(/origin: PR #(\d+)(?!\d)|Opened as PR #(\d+) \(/);
  return match ? parseInt(match[1] || match[2], 10) : null;
}

module.exports = {
  phraseRegex,
  wholeCommentRegex,
  matchVerdict,
  matchRollingQaVerdict,
  nextRollingQaAction,
  rollingQaVerdictLog,
  otherQaDecliners,
  RELEASE_DECLINE_PHRASES,
  RELEASE_APPROVE_PHRASES,
  RELEASE_APPROVE_WHOLE_COMMENT,
  RELEASE_QA_APPROVE_PHRASES,
  RELEASE_QA_DECLINE_PHRASES,
  ROLLING_QA_APPROVE_PHRASES,
  ROLLING_QA_APPROVE_WHOLE_COMMENT,
  ROLLING_QA_DECLINE_PHRASES,
  ROLLING_QA_APPROVE_EMOJI,
  ROLLING_QA_DECLINE_EMOJI,
  nextReleaseAction, computeVerdict, parseLogins, parseApproverNames, isApproverLogin, mentionList, featureApproverUnsetMessage, FEATURE_APPROVER_UNSET, selectFilingsToCloseOnRelease, parseFilingPrNumber, DECLINE_RE, APPROVE_RE, QA_APPROVE_RE, QA_DECLINE_RE };
