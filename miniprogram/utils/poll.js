const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTIONS = 4;
const MAX_POLL_OPTION_LENGTH = 25;
const MIN_POLL_MINUTES = 5;
const MAX_POLL_MINUTES = 7 * 24 * 60;
const DEFAULT_POLL_MINUTES = 24 * 60;

const POLL_DAYS = Array.from({ length: 8 }, (_, index) => index);
const POLL_HOURS = Array.from({ length: 24 }, (_, index) => index);
const POLL_MINUTES = Array.from({ length: 60 }, (_, index) => index);

function clampPollDuration(days, hours, minutes) {
  let d = Math.max(0, Math.min(7, Number.isFinite(Number(days)) ? Math.floor(Number(days)) : 0));
  let h = Math.max(0, Math.min(23, Number.isFinite(Number(hours)) ? Math.floor(Number(hours)) : 0));
  let m = Math.max(0, Math.min(59, Number.isFinite(Number(minutes)) ? Math.floor(Number(minutes)) : 0));
  if (d >= 7) {
    d = 7;
    h = 0;
    m = 0;
  } else if (d === 0 && h === 0 && m < MIN_POLL_MINUTES) {
    m = MIN_POLL_MINUTES;
  }
  const totalMinutes = d * 1440 + h * 60 + m;
  return { days: d, hours: h, minutes: m, totalMinutes };
}

function splitPollDuration(totalMinutes = DEFAULT_POLL_MINUTES) {
  const safe = Math.max(MIN_POLL_MINUTES, Math.min(MAX_POLL_MINUTES, Math.round(Number(totalMinutes) || DEFAULT_POLL_MINUTES)));
  const days = Math.floor(safe / 1440);
  const hours = Math.floor((safe % 1440) / 60);
  const minutes = safe % 60;
  return clampPollDuration(days, hours, minutes);
}

function formatPollDuration(duration) {
  const { days, hours, minutes } = typeof duration === 'number' ? splitPollDuration(duration) : clampPollDuration(duration?.days, duration?.hours, duration?.minutes);
  const parts = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (minutes > 0 || !parts.length) parts.push(`${minutes} 分钟`);
  return parts.join(' ');
}

function normalizePollOption(raw) {
  return typeof raw === 'string' ? raw.replace(/[\r\n]+/g, ' ') : '';
}

function validatePollDraft(options = [], durationMinutes = DEFAULT_POLL_MINUTES) {
  if (!Array.isArray(options) || options.length < MIN_POLL_OPTIONS || options.length > MAX_POLL_OPTIONS) {
    return { valid: false, reason: '请填写 2—4 个投票选项', duplicate: false };
  }
  const normalized = [];
  const seen = new Set();
  for (const raw of options) {
    const text = normalizePollOption(raw).trim();
    if (!text) return { valid: false, reason: '', duplicate: false };
    if (Array.from(text).length > MAX_POLL_OPTION_LENGTH) {
      return { valid: false, reason: `每个选项最多 ${MAX_POLL_OPTION_LENGTH} 个字`, duplicate: false };
    }
    if (/[\u0000-\u001f\u007f]/.test(text)) {
      return { valid: false, reason: '选项包含不支持的字符', duplicate: false };
    }
    const key = text.toLowerCase();
    if (seen.has(key)) return { valid: false, reason: '选项不能重复', duplicate: true };
    seen.add(key);
    normalized.push(text);
  }
  const safeMinutes = Math.round(Number(durationMinutes));
  if (!Number.isSafeInteger(safeMinutes) || safeMinutes < MIN_POLL_MINUTES || safeMinutes > MAX_POLL_MINUTES) {
    return { valid: false, reason: '投票时长需在 5 分钟至 7 天之间', duplicate: false };
  }
  return { valid: true, reason: '', duplicate: false, options: normalized, durationMinutes: safeMinutes };
}

function formatRemainingText(expiresAt, now = Date.now()) {
  const remainingMs = Number(expiresAt) - now;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '最终结果';
  const totalMinutes = Math.ceil(remainingMs / 60000);
  if (totalMinutes < 1) return '剩余不足 1 分钟';
  if (totalMinutes < 60) return `剩余 ${totalMinutes} 分钟`;
  const totalHours = Math.floor(remainingMs / 3600000);
  if (totalHours < 24) return `剩余 ${Math.max(1, totalHours)} 小时`;
  const days = Math.floor(totalHours / 24);
  return `剩余 ${days} 天`;
}

function nextPollTickMs(expiresAt, now = Date.now()) {
  const remainingMs = Number(expiresAt) - now;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return Infinity;
  if (remainingMs <= 60000) return Math.max(500, remainingMs + 50);
  if (remainingMs <= 3600000) return Math.min(remainingMs + 50, 60000 - ((now % 60000) || 0) + 100);
  return Math.min(remainingMs + 50, 300000);
}

function buildPollDisplay(poll, now = Date.now()) {
  if (!poll || !Array.isArray(poll.options) || poll.options.length < MIN_POLL_OPTIONS) return null;
  const expiresAt = Number(poll.expiresAt) || 0;
  const ended = Boolean(poll.ended) || (expiresAt > 0 && now >= expiresAt);
  const viewerChoice = Number.isInteger(poll.viewerChoice) && poll.viewerChoice >= 0 && poll.viewerChoice < poll.options.length
    ? poll.viewerChoice : -1;
  const hasCounts = Array.isArray(poll.counts) && poll.counts.length === poll.options.length;
  const counts = hasCounts ? poll.counts.map(n => Math.max(0, Number(n) || 0)) : [];
  const totalVotes = hasCounts
    ? counts.reduce((sum, n) => sum + n, 0)
    : Math.max(0, Number(poll.totalVotes) || 0);
  const showResults = Boolean(hasCounts && (ended || viewerChoice >= 0 || poll.isAuthor));
  const canVote = !ended && viewerChoice < 0 && !poll.isAuthor;

  let maxCount = 0;
  let leaderCount = 0;
  if (showResults && totalVotes > 0) {
    maxCount = Math.max(...counts);
    if (maxCount > 0) leaderCount = counts.filter(n => n === maxCount).length;
  }
  // 并列占满全部选项时（例如 50%/50%），结束状态不强行指定单一获胜者；部分选项并列领先时同等高亮。
  const allTied = leaderCount === poll.options.length && leaderCount > 1;

  const options = poll.options.map((label, index) => {
    const count = showResults ? counts[index] : 0;
    const ratio = showResults && totalVotes > 0 ? count / totalVotes : 0;
    const percent = showResults && totalVotes > 0 ? Math.round(ratio * 100) : 0;
    const isLeader = showResults && totalVotes > 0 && maxCount > 0 && count === maxCount && !(ended && allTied);
    const isSelected = viewerChoice === index;
    return {
      index,
      label,
      count,
      percent,
      ratio: Number(ratio.toFixed(4)),
      isLeader,
      isSelected,
    };
  });

  const statusText = ended ? '最终结果' : formatRemainingText(expiresAt, now);
  const footerText = `${totalVotes} 人参与 · ${statusText}`;

  return {
    options,
    totalVotes,
    expiresAt,
    ended,
    showResults,
    canVote,
    viewerChoice,
    isAuthor: Boolean(poll.isAuthor),
    version: Number(poll.version) || 0,
    statusText,
    footerText,
    needsEndedRefresh: ended && !hasCounts,
  };
}

module.exports = {
  MIN_POLL_OPTIONS,
  MAX_POLL_OPTIONS,
  MAX_POLL_OPTION_LENGTH,
  MIN_POLL_MINUTES,
  MAX_POLL_MINUTES,
  DEFAULT_POLL_MINUTES,
  POLL_DAYS,
  POLL_HOURS,
  POLL_MINUTES,
  clampPollDuration,
  splitPollDuration,
  formatPollDuration,
  normalizePollOption,
  validatePollDraft,
  formatRemainingText,
  nextPollTickMs,
  buildPollDisplay,
};
