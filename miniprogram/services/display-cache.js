const PREFIX = 'cui.display.v1.';
const INDEX = PREFIX + 'index';
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRY = 320 * 1024;
const MAX_ENTRIES = 128;
const DAY = 86400000;
let sequence = 0;
let index;
let revision = 0;
const deferred = new Map();
let scheduled = false;
let batching = false;

function commitIndex() {
  if (batching) return;
  try { if (index.length) wx.setStorageSync(INDEX, index); else wx.removeStorageSync(INDEX); } catch (_) {}
}

// 仅合并可从云端重建的展示快照。退出、写操作和权限变化使排队的数据立即失效。
function writeLater(owner, group, key, value, ttl) {
  if (typeof setTimeout !== 'function') return write(owner, group, key, value, ttl);
  deferred.set(JSON.stringify([owner, group, key]), { owner, group, key, value, until: Date.now() + ttl });
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    if (!deferred.size) return;
    const before = entries();
    batching = true;
    try {
      for (const row of deferred.values()) {
        const remaining = row.until - Date.now();
        if (remaining > 0) write(row.owner, row.group, row.key, row.value, remaining);
      }
    } finally {
      deferred.clear();
      batching = false;
      if (before !== index) commitIndex();
    }
  }, 350);
}

function entries() {
  if (!index) {
    try {
      const stored = wx.getStorageSync(INDEX);
      index = Array.isArray(stored) ? stored.filter(row => typeof row?.slot === 'string' &&
        row.slot.startsWith(PREFIX + 'item.') && Number.isFinite(row.bytes)) : [];
    } catch (_) { index = []; }
  }
  return index;
}
function discard(predicate) {
  const old = entries();
  const removed = old.filter(predicate);
  if (!removed.length) return;
  index = old.filter(row => !removed.includes(row));
  for (const row of removed) {
    try { wx.removeStorageSync(row.slot); } catch (_) {}
  }
  commitIndex();
}
function fence() { revision++; deferred.clear(); }
function clear(owner, group) {
  fence();
  discard(row => (owner === undefined || row.owner === owner) && (!group || row.group === group));
}
function invalidateKeys(group, matches) {
  fence();
  discard(row => row.group === group && matches(row.key));
}
function read(owner, group, key) {
  const row = entries().find(item => item.owner === owner && item.group === group && item.key === key);
  if (!row) return null;
  if (row.until > Date.now()) {
    try {
      const value = wx.getStorageSync(row.slot);
      if (value) return JSON.parse(value);
    } catch (_) {}
  }
  discard(item => item === row);
  return null;
}
function write(owner, group, key, value, ttl = DAY) {
  if (!owner || !value) return;
  if (!batching && deferred.size) deferred.delete(JSON.stringify([owner, group, key]));
  try {
    const postIds = new Set();
    const encoded = JSON.stringify(value, group === 'square' ? (field, item) => {
      if (field === '_id' && typeof item === 'string' && /^[pn]_/.test(item) && postIds.size <= 128) postIds.add(item);
      return item;
    } : undefined);
    const bytes = encoded.length * 3;
    if (bytes > MAX_ENTRY || /wxfile:\/\/tmp|[?&](?:token|signature|sign|q-signature)=/i.test(encoded)) {
      discard(row => row.owner === owner && row.group === group && row.key === key);
      return;
    }
    const now = Date.now();
    discard(row => row.until <= now);
    const list = entries();
    const row = list.find(item => item.owner === owner && item.group === group && item.key === key);
    if (row && row.until - now > ttl / 2 && wx.getStorageSync(row.slot) === encoded) return;
    let slot = row?.slot;
    if (!slot) {
      const prefix = PREFIX + 'item.' + now.toString(36) + '.';
      do { slot = prefix + (++sequence); } while (list.some(item => item.slot === slot));
    }
    // Commit the payload before advertising the entry. Storage failure leaves the live result usable.
    wx.setStorageSync(slot, encoded);
    index = list.filter(item => item !== row);
    index.push({ owner, group, key, slot, bytes, until: now + ttl,
      ...(group === 'square' && postIds.size <= 128 ? { postIds: [...postIds] } : {}) });
    let total = index.reduce((sum, item) => sum + item.bytes, 0);
    while (total > MAX_BYTES || index.length > MAX_ENTRIES) {
      const oldest = index.shift();
      total -= oldest.bytes;
      wx.removeStorageSync(oldest.slot);
    }
    commitIndex();
  } catch (_) {}
}
// Update confirmed snapshots without extending their original disclosure lifetime.
function reconcile(group, postId, transform) {
  fence();
  for (const row of entries().slice()) {
    if (row.group !== group || (row.postIds && !row.postIds.includes(postId))) continue;
    const value = read(row.owner, group, row.key);
    if (!value) continue;
    const changed = transform(row, value);
    if (changed) write(row.owner, group, row.key, value, row.until - Date.now());
  }
}
module.exports = { read, write, writeLater, clear, invalidateKeys, reconcile, fence, revision: () => revision, DAY };
