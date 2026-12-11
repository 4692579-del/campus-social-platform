const { requireSchool, sameScope } = require('./campus');

const MAX_RECORDS = 1000;
const RECORD_PATTERNS = {
  visited: /^[pn]_[a-f0-9]{40}$/,
  people: /^[1-9][0-9]{7}$/,
};
const BROWSING_HISTORY_ACTIONS = ['listBrowsingHistory', 'recordBrowsingHistory', 'removeBrowsingHistory'];
const BROWSING_HISTORY_CODES = ['INVALID_HISTORY_KIND', 'INVALID_HISTORY_TARGET'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function validateKind(kind) {
  if (!Object.prototype.hasOwnProperty.call(RECORD_PATTERNS, kind)) {
    fail('INVALID_HISTORY_KIND', '不支持的浏览记录类型');
  }
  return kind;
}

function normalizeIds(kind, rawIds, { required = true } = {}) {
  const pattern = RECORD_PATTERNS[kind];
  if (!Array.isArray(rawIds)) fail('INVALID_HISTORY_TARGET', '浏览记录参数不正确');
  const valid = [];
  const seen = new Set();
  for (const id of rawIds) {
    if (typeof id !== 'string' || !pattern.test(id)) {
      fail('INVALID_HISTORY_TARGET', '浏览记录条目格式不正确');
    }
    if (!seen.has(id)) {
      seen.add(id);
      valid.push(id);
      if (valid.length >= MAX_RECORDS) break;
    }
  }
  if (required && !valid.length) fail('INVALID_HISTORY_TARGET', '请提供有效的浏览记录条目');
  return valid;
}

function cleanStoredItems(kind, items) {
  const pattern = RECORD_PATTERNS[kind];
  if (!Array.isArray(items)) return [];
  const valid = [];
  const seen = new Set();
  for (const id of items) {
    if (typeof id === 'string' && pattern.test(id) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
      if (valid.length >= MAX_RECORDS) break;
    }
  }
  return valid;
}

function createBrowsingHistoryService(db) {
  const collectionName = 'browsing_history';
  const docIdFor = (userId, kind) => `${userId}:${kind}`;

  return async function handleBrowsingHistory(action, event, user) {
    const kind = validateKind(event && event.kind);
    const schoolId = kind === 'visited' && event.scope === 'campus' ? requireSchool(user, event.schoolId) : '';
    const docId = docIdFor(user._id, schoolId ? 'campus:' + schoolId + ':' + kind : kind);
    const users = source => source.collection('users').doc(user._id);
    const verifySchool = async source => { if (schoolId) requireSchool((await users(source).get()).data, schoolId); };

    if (action === 'listBrowsingHistory') {
      const result = await db.collection(collectionName).doc(docId).get();
      const doc = result && result.data;
      await verifySchool(db);
      if (!doc) return { kind, exists: false, items: [], version: 0 };
      return {
        kind,
        exists: true,
        items: cleanStoredItems(kind, doc.items),
        version: Number.isSafeInteger(doc.version) && doc.version >= 0 ? doc.version : 1,
      };
    }

    if (action === 'recordBrowsingHistory') {
      const hasSingle = Object.prototype.hasOwnProperty.call(event, 'targetId') && event.targetId !== undefined;
      const hasBatch = Object.prototype.hasOwnProperty.call(event, 'targetIds') && event.targetIds !== undefined;
      if (hasSingle === hasBatch) {
        fail('INVALID_HISTORY_TARGET', '请提供有效的浏览记录条目');
      }
      const incoming = hasSingle
        ? normalizeIds(kind, [event.targetId])
        : normalizeIds(kind, event.targetIds, { required: false });

      if (schoolId && hasBatch) fail('INVALID_HISTORY_TARGET', '校园浏览记录按实际访问写入');
      let outcome;
      await db.runTransaction(async transaction => {
        await verifySchool(transaction);
        if (schoolId) {
          const post = (await transaction.collection('square_posts').doc(incoming[0]).get()).data;
          if (!sameScope(post, 'campus', schoolId) || post.status !== 'published') fail('INVALID_HISTORY_TARGET', '校园动态已不可见');
        }
        const ref = transaction.collection(collectionName).doc(docId);
        const existing = (await ref.get()).data;
        const currentItems = existing ? cleanStoredItems(kind, existing.items) : [];
        const currentVersion = existing && Number.isSafeInteger(existing.version) && existing.version >= 0 ? existing.version : 0;

        // 首次迁移本机历史仅在云端尚无文档时生效，已有云端记录（含已清空）不被本机旧数据覆盖。
        if (hasBatch && existing) {
          outcome = { kind, exists: true, items: currentItems, version: currentVersion };
          return;
        }

        const nextItems = hasSingle
          ? [incoming[0], ...currentItems.filter(id => id !== incoming[0])].slice(0, MAX_RECORDS)
          : incoming;

        if (existing && nextItems.length === currentItems.length && nextItems.every((id, index) => id === currentItems[index])) {
          outcome = { kind, exists: true, items: currentItems, version: currentVersion };
          return;
        }

        const nextVersion = currentVersion + 1;
        await ref.set({
          data: {
            userId: user._id,
            kind,
            ...(schoolId ? { scope: 'campus', schoolId } : {}),
            items: nextItems,
            version: nextVersion,
            updatedAt: db.serverDate(),
          },
        });
        outcome = { kind, exists: true, items: nextItems, version: nextVersion };
      });
      return outcome;
    }

    if (action === 'removeBrowsingHistory') {
      const removedList = normalizeIds(kind, event.targetIds);
      const removed = new Set(removedList);

      let outcome;
      await db.runTransaction(async transaction => {
        await verifySchool(transaction);
        const ref = transaction.collection(collectionName).doc(docId);
        const existing = (await ref.get()).data;
        const currentItems = existing ? cleanStoredItems(kind, existing.items) : [];
        const currentVersion = existing && Number.isSafeInteger(existing.version) && existing.version >= 0 ? existing.version : 0;
        const remaining = currentItems.filter(id => !removed.has(id));
        const nextVersion = currentVersion + 1;

        if (existing && remaining.length === currentItems.length) {
          outcome = { kind, exists: true, items: currentItems, version: currentVersion };
          return;
        }

        await ref.set({
          data: {
            userId: user._id,
            kind,
            ...(schoolId ? { scope: 'campus', schoolId } : {}),
            items: remaining,
            version: nextVersion,
            updatedAt: db.serverDate(),
          },
        });
        outcome = { kind, exists: true, items: remaining, version: nextVersion };
      });
      return outcome;
    }

    fail('INVALID_ACTION', '不支持此操作');
  };
}

module.exports = {
  MAX_RECORDS,
  BROWSING_HISTORY_ACTIONS,
  BROWSING_HISTORY_CODES,
  createBrowsingHistoryService,
};
