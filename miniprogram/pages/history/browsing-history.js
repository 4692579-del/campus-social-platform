const recordIds = {
  visited: /^[pn]_[a-f0-9]{40}$/,
  people: /^[1-9][0-9]{7}$/,
};
const scopeParams = schoolId => schoolId ? { scope: 'campus', schoolId } : {};
const MAX_RECORDS = 1000;
const epochs = new Map();
const inFlightSync = new Map();

function storageKey(ownerId, kind, schoolId = '') {
  if (schoolId) return 'cui:browsing-history:campus:' + JSON.stringify([ownerId, schoolId, kind]);
  return `cui:browsing-history:v1:${ownerId}:${kind}`; }
function getEpoch(ownerId, kind, schoolId) { return epochs.get(storageKey(ownerId, kind, schoolId)) || 0; }
function bumpEpoch(ownerId, kind, schoolId) {
  const key = storageKey(ownerId, kind, schoolId);
  const next = (epochs.get(key) || 0) + 1;
  epochs.set(key, next);
  return next;
}

function sanitize(kind, rows) {
  const pattern = recordIds[kind];
  if (!pattern || !Array.isArray(rows)) return [];
  return [...new Set(rows.filter(id => typeof id === 'string' && pattern.test(id)))].slice(0, MAX_RECORDS);
}

function writeLocal(ownerId, kind, rows, storage = wx, schoolId = '') {
  try {
    storage.setStorageSync(storageKey(ownerId, kind, schoolId), sanitize(kind, rows));
    return true;
  } catch (_) {
    return false;
  }
}

function hasCloud(api) {
  return Boolean(api && api.cloud && typeof api.cloud.callFunction === 'function');
}

async function callHistoryCloud(action, data, api = wx) {
  const users = require('../../services/user');
  const version = users.getSessionVersion?.();
  const auth = users.cloudSession?.(api);
  const response = await api.cloud.callFunction({
    name: users.USER_SERVICE_FUNCTION,
    data: { action, ...data, ...auth },
  });
  if (version !== users.getSessionVersion?.()) throw new Error('登录状态已变更');
  const payload = response && response.result;
  if (!payload || !payload.success || !payload.browsingHistory) {
    if (!auth?.sessionToken || auth.sessionToken === users.cloudSession?.(api)?.sessionToken) users.rejectSession?.(payload?.code);
    const error = new Error(payload?.message || '浏览记录同步失败，请重试');
    error.code = payload?.code || 'SERVICE_ERROR';
    throw error;
  }
  return payload.browsingHistory;
}

function read(ownerId, kind, storage = wx, schoolId = '') {
  const pattern = recordIds[kind];
  if (!ownerId || !pattern) return [];
  try {
    return sanitize(kind, storage.getStorageSync(storageKey(ownerId, kind, schoolId)));
  } catch (_) {
    return [];
  }
}

function record(ownerId, kind, id, storage = wx, schoolId = '') {
  if (!ownerId || typeof id !== 'string' || !recordIds[kind]?.test(id)) return false;
  let wrote = false;
  let epoch = 0;
  try {
    const rows = read(ownerId, kind, storage, schoolId);
    epoch = bumpEpoch(ownerId, kind, schoolId);
    if (rows[0] !== id) storage.setStorageSync(storageKey(ownerId, kind, schoolId), [id, ...rows.filter(other => other !== id)].slice(0, MAX_RECORDS));
    wrote = true;
  } catch (_) {
    // 本地存储失败时仍允许正常阅读。
    return false;
  }
  if (wrote && hasCloud(storage)) {
    callHistoryCloud('recordBrowsingHistory', { kind, targetId: id, ...scopeParams(schoolId) }, storage)
      .then(result => {
        if (getEpoch(ownerId, kind, schoolId) === epoch) writeLocal(ownerId, kind, result.items, storage, schoolId);
      })
      .catch(() => {
        // 云端同步失败不打断阅读，保留本地记录待下次同步。
      });
  }
  return wrote;
}

function remove(ownerId, kind, ids, storage = wx, schoolId = '') {
  if (!ownerId || !recordIds[kind] || !Array.isArray(ids) || !ids.length) return null;
  try {
    const removed = new Set(ids);
    const rows = read(ownerId, kind, storage, schoolId);
    const remaining = rows.filter(id => !removed.has(id));
    bumpEpoch(ownerId, kind, schoolId);
    if (remaining.length !== rows.length) storage.setStorageSync(storageKey(ownerId, kind, schoolId), remaining);
    return remaining;
  } catch (_) {
    return null;
  }
}

async function sync(ownerId, kind, storage = wx, schoolId = '') {
  if (!ownerId || !recordIds[kind]) return [];
  if (!hasCloud(storage)) return read(ownerId, kind, storage, schoolId);
  const key = storageKey(ownerId, kind, schoolId);
  if (inFlightSync.has(key)) return inFlightSync.get(key);
  const startEpoch = getEpoch(ownerId, kind, schoolId);
  const task = (async () => {
    const remote = await callHistoryCloud('listBrowsingHistory', { kind, ...scopeParams(schoolId) }, storage);
    if (!remote.exists) {
      if (schoolId) return read(ownerId, kind, storage, schoolId);
      const localIds = read(ownerId, kind, storage, schoolId);
      if (!localIds.length) return [];
      const migrated = await callHistoryCloud('recordBrowsingHistory', { kind, targetIds: localIds }, storage);
      const items = sanitize(kind, migrated.items);
      if (getEpoch(ownerId, kind, schoolId) === startEpoch) writeLocal(ownerId, kind, items, storage, schoolId);
      return getEpoch(ownerId, kind, schoolId) === startEpoch ? items : read(ownerId, kind, storage, schoolId);
    }
    const items = sanitize(kind, remote.items);
    if (getEpoch(ownerId, kind, schoolId) === startEpoch) {
      writeLocal(ownerId, kind, items, storage, schoolId);
      return items;
    }
    return read(ownerId, kind, storage, schoolId);
  })().finally(() => {
    if (inFlightSync.get(key) === task) inFlightSync.delete(key);
  });
  inFlightSync.set(key, task);
  return task;
}

async function removeCloud(ownerId, kind, ids, storage = wx, schoolId = '') {
  if (!ownerId || !recordIds[kind] || !Array.isArray(ids) || !ids.length) return null;
  const validIds = sanitize(kind, ids);
  if (!validIds.length) return null;
  if (!hasCloud(storage)) return remove(ownerId, kind, validIds, storage);
  try {
    const remote = await callHistoryCloud('removeBrowsingHistory', { kind, targetIds: validIds, ...scopeParams(schoolId) }, storage);
    const remaining = sanitize(kind, remote.items);
    bumpEpoch(ownerId, kind, schoolId);
    writeLocal(ownerId, kind, remaining, storage, schoolId);
    return remaining;
  } catch (_) {
    return null;
  }
}

module.exports = { read, record, remove, sync, removeCloud };
