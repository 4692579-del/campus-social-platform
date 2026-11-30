const recordIds = {
  visited: /^[pn]_[a-f0-9]{40}$/,
  people: /^[1-9][0-9]{7}$/,
};
const MAX_RECORDS = 1000;
function storageKey(ownerId, kind) { return `cui:browsing-history:v1:${ownerId}:${kind}`; }

function read(ownerId, kind, storage = wx) {
  const pattern = recordIds[kind];
  if (!ownerId || !pattern) return [];
  const rows = storage.getStorageSync(storageKey(ownerId, kind));
  return Array.isArray(rows) ? [...new Set(rows.filter(id => typeof id === 'string' && pattern.test(id)))].slice(0, MAX_RECORDS) : [];
}

function record(ownerId, kind, id, storage = wx) {
  if (!ownerId || typeof id !== 'string' || !recordIds[kind]?.test(id)) return false;
  try {
    const rows = read(ownerId, kind, storage);
    if (rows[0] !== id) storage.setStorageSync(storageKey(ownerId, kind), [id, ...rows.filter(other => other !== id)].slice(0, MAX_RECORDS));
    return true;
  } catch (_) {
    // 本地存储失败时仍允许正常阅读。
    return false;
  }
}

function remove(ownerId, kind, ids, storage = wx) {
  if (!ownerId || !recordIds[kind] || !Array.isArray(ids) || !ids.length) return null;
  try {
    const removed = new Set(ids);
    const rows = read(ownerId, kind, storage);
    const remaining = rows.filter(id => !removed.has(id));
    if (remaining.length !== rows.length) storage.setStorageSync(storageKey(ownerId, kind), remaining);
    return remaining;
  } catch (_) {
    return null;
  }
}

module.exports = { read, record, remove };
