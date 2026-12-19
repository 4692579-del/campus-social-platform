const { token } = require('../utils/post-view');

const storageKey = (owner, schoolId) => schoolId ? 'campus.draft.' + JSON.stringify([owner, schoolId]) : `square.draft.${owner}`;

function ownsUpload(owner, fileID) {
  return typeof fileID === 'string' && fileID.startsWith('cloud://') && fileID.includes(`/square-uploads/${owner}/`);
}

function normalizePollDraft(poll) {
  if (!poll || typeof poll !== 'object' || poll.enabled !== true) return null;
  const options = Array.isArray(poll.options)
    ? poll.options.slice(0, 4).map(item => (typeof item === 'string' ? item.replace(/[\r\n]+/g, ' ') : ''))
    : ['', ''];
  while (options.length < 2) options.push('');
  const durationMinutes = Number.isSafeInteger(poll.durationMinutes) && poll.durationMinutes >= 5 && poll.durationMinutes <= 10080
    ? poll.durationMinutes : 1440;
  return { enabled: true, options, durationMinutes };
}

function normalize(owner, draft) {
  const images = Array.isArray(draft.images) ? draft.images
    .filter(image => image && ownsUpload(owner, image.fileID)).slice(0, 9)
    .map(({ key, fileID, type, width, height, poster }) => ({ key: key || fileID, fileID, type: type || 'jpg',
      ...(width > 0 && height > 0 ? { width, height } : {}),
      ...(type === 'mp4' && ownsUpload(owner, poster?.fileID) ? { poster: { fileID: poster.fileID } } : {}),
    })) : [];
  const poll = images.length ? null : normalizePollDraft(draft.poll);
  const { poll: _ignored, ...rest } = draft;
  return { ...rest, images, ...(poll ? { poll } : {}) };
}

function list(owner, schoolId = '') {
  if (!owner) return [];
  const stored = wx.getStorageSync(storageKey(owner, schoolId));
  const rows = Array.isArray(stored?.items) ? stored.items : typeof stored?.content === 'string'
    ? [{ ...stored, id: 'legacy', revision: 'legacy' }] : [];
  return rows.filter(row => row?.id && row.revision && typeof row.content === 'string').map(row => normalize(owner, row));
}

function get(owner, id, schoolId) {
  return list(owner, schoolId).find(draft => draft.id === id);
}

function save(owner, id, revision, snapshot, schoolId) {
  const rows = list(owner, schoolId);
  if (id && !rows.some(draft => draft.id === id && draft.revision === revision)) return null;
  const draft = normalize(owner, { ...snapshot, id: id || token(), revision: token() });
  wx.setStorageSync(storageKey(owner, schoolId), { items: [draft, ...rows.filter(row => row.id !== draft.id)] });
  return draft;
}

function remove(owner, id, revision, schoolId) {
  if (!id) return true;
  const rows = list(owner, schoolId);
  const draft = rows.find(row => row.id === id);
  if (!draft) return true;
  if (draft.revision !== revision) return false;
  const items = rows.filter(row => row.id !== id);
  if (items.length) wx.setStorageSync(storageKey(owner, schoolId), { items });
  else wx.removeStorageSync(storageKey(owner, schoolId));
  return true;
}

function unusedUploads(owner, files, schoolId = '') {
  const referenced = new Set();
  for (const draft of [...list(owner), ...(schoolId ? list(owner, schoolId) : [])]) {
    for (const image of draft.images) {
      referenced.add(image.fileID);
      if (image.poster) referenced.add(image.poster.fileID);
    }
  }
  return [...files].filter(fileID => ownsUpload(owner, fileID) && !referenced.has(fileID));
}

module.exports = { list, get, save, remove, unusedUploads };
