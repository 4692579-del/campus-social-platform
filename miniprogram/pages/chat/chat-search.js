const MAX_QUERY_LENGTH = 50;
const MAX_HISTORY = 8;

function trimQuery(raw) {
  return Array.from(String(raw || '').trim()).slice(0, MAX_QUERY_LENGTH).join('');
}

function formatSearchTime(ms, nowMs = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const now = new Date(nowMs);
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const dayStart = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((dayStart(now) - dayStart(d)) / 86400000);
  if (diffDays === 0) return '今天 ' + hm;
  if (diffDays === 1) return '昨天 ' + hm;
  if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

function formatPhotoDate(ms, nowMs = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const now = new Date(nowMs);
  if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

function highlightSnippet(content, query) {
  const clean = String(content || '').replace(/[\r\n]+/g, ' ');
  const needle = trimQuery(query);
  if (!needle) return [{ text: clean, hit: false }];
  const lower = clean.toLowerCase();
  const target = needle.toLowerCase();
  const first = lower.indexOf(target);
  if (first < 0) return [{ text: clean, hit: false }];
  // Window long messages around the first match so the highlight is always visible.
  const lead = 18;
  const maxChars = 90;
  let start = 0;
  let end = clean.length;
  if (clean.length > maxChars) {
    start = Math.max(0, first - lead);
    end = Math.min(clean.length, start + maxChars);
    if (end - start < maxChars) start = Math.max(0, end - maxChars);
  }
  const slice = clean.slice(start, end);
  const sliceLower = slice.toLowerCase();
  const parts = [];
  if (start > 0) parts.push({ text: '…', hit: false });
  let pos = 0;
  while (pos < slice.length) {
    const idx = sliceLower.indexOf(target, pos);
    if (idx < 0) {
      parts.push({ text: slice.slice(pos), hit: false });
      break;
    }
    if (idx > pos) parts.push({ text: slice.slice(pos, idx), hit: false });
    parts.push({ text: slice.slice(idx, idx + target.length), hit: true });
    pos = idx + target.length;
  }
  if (end < clean.length) parts.push({ text: '…', hit: false });
  return parts;
}

function searchLocalMessages(messages, { query = '', filter = 'all', sender = 'all', removals } = {}) {
  const needle = trimQuery(query).toLowerCase();
  if (filter !== 'image' && !needle) return [];
  const results = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.recalled || removals?.has(m.seq)) continue;
    if (sender === 'mine' && !m.mine) continue;
    if (sender === 'peer' && m.mine) continue;
    if (filter === 'image') {
      if (m.type !== 'image') continue;
    } else if (m.type !== 'text' || !String(m.content || '').toLowerCase().includes(needle)) {
      continue;
    }
    results.push({
      seq: m.seq,
      type: m.type,
      content: m.content || '',
      createdAt: m.createdAt,
      mine: !!m.mine,
      url: m.displayUrl || m.url || '',
    });
  }
  return results;
}

function formatResultRow(item, { query = '', peer = {}, myAvatar = '', now = Date.now() } = {}) {
  const mine = !!item.mine;
  return {
    seq: item.seq,
    type: item.type,
    mine,
    senderName: mine ? '我' : (peer.nickname || '对方'),
    avatar: (mine ? myAvatar : peer.avatarFileID) || '/images/avatar.png',
    timeText: formatSearchTime(item.createdAt, now),
    photoDate: formatPhotoDate(item.createdAt, now),
    url: item.url || '',
    segments: item.type === 'text' ? highlightSnippet(item.content, query) : [],
  };
}

function readSearchHistory(storageKey, api = typeof wx !== 'undefined' ? wx : null) {
  if (!storageKey || !api?.getStorageSync) return [];
  try {
    const raw = api.getStorageSync(storageKey);
    if (!Array.isArray(raw)) return [];
    return raw.filter(item => typeof item === 'string' && item.trim()).slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function saveSearchHistory(storageKey, query, api = typeof wx !== 'undefined' ? wx : null) {
  const word = trimQuery(query);
  if (!storageKey || !word || !api?.setStorageSync) return readSearchHistory(storageKey, api);
  const next = [word, ...readSearchHistory(storageKey, api).filter(item => item !== word)].slice(0, MAX_HISTORY);
  try {
    api.setStorageSync(storageKey, next);
  } catch { /* Keep search usable even when local storage is full. */ }
  return next;
}

function clearSearchHistory(storageKey, api = typeof wx !== 'undefined' ? wx : null) {
  if (!storageKey || !api?.removeStorageSync) return [];
  try {
    api.removeStorageSync(storageKey);
  } catch { /* Ignore storage errors. */ }
  return [];
}

module.exports = {
  MAX_QUERY_LENGTH,
  trimQuery,
  formatSearchTime,
  formatPhotoDate,
  highlightSnippet,
  searchLocalMessages,
  formatResultRow,
  readSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
};
