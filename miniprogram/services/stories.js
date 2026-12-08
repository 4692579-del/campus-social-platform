function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const display = require('./display-cache');
const users = require('./user');
const media = require('./post-images');

let cachedKey = '';
let cachedGroups = null;
let cachedAt = 0, revision = 0;
let inFlight = null;
let mutations = 0;
let expiryTimer = null;
const FRESH_MS = 20000;
const changeListeners = new Set();

function emitChange() {
  revision++;
  const snap = cached() || [];
  for (const fn of changeListeners) {
    try { fn(snap); } catch (_) {}
  }
}

function onChange(fn) {
  if (typeof fn !== 'function') return () => {};
  changeListeners.add(fn);
  cached();
  return () => {
    changeListeners.delete(fn);
    if (!changeListeners.size && expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };
}

function sessionKey() {
  return users.searchSessionKey();
}

function requireStoryUser() {
  if (!users.getCachedUser()) throw Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' });
}

function ensureSession() {
  const key = sessionKey();
  if (key !== cachedKey) {
    const user = users.getCachedUser();
    cachedKey = key;
    cachedGroups = user ? display.read(user._id, 'stories', 'groups') : null;
    cachedAt = 0;
    inFlight = null;
    mutations = 0;
    revision++;
  }
  return key;
}

function cached() {
  const key = ensureSession();
  const now = Date.now();
  const expired = row => !row.pending && row.expiresAt <= now;
  if (cachedGroups?.some(group => require('./square').isBlocked(group.accountId))) {
    cachedGroups = cachedGroups.filter(group => !require('./square').isBlocked(group.accountId));
  }
  if (cachedGroups?.some(group => group.items.some(expired))) {
    cachedGroups = sortGroups(cachedGroups.map(group => {
      const items = group.items.filter(row => !expired(row));
      return { ...group, items, latestAt: items[0]?.createdAt, hasUnseen: items.some(row => !row.viewed) };
    }).filter(group => group.items.length));
  }
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  if (changeListeners.size && cachedGroups) {
    let nextExpiry = Infinity;
    for (const group of cachedGroups) {
      for (const item of group.items) {
        if (!item.pending && Number.isFinite(item.expiresAt)) nextExpiry = Math.min(nextExpiry, item.expiresAt);
      }
    }
    if (Number.isFinite(nextExpiry)) {
      expiryTimer = setTimeout(() => {
        expiryTimer = null;
        if (key !== sessionKey()) return;
        const previous = cachedGroups;
        if (cached() !== previous) emitChange();
      }, Math.max(1, nextExpiry - Date.now()));
    }
  }
  return cachedGroups;
}

function invalidate() {
  revision++;
  cachedAt = 0;
}

async function callStory(action, data = {}) {
  requireStoryUser();
  const key = ensureSession(), mutation = action !== 'listStories' && action !== 'listStoryViewers';
  const auth = users.cloudSession?.();
  if (mutation) { mutations++; revision++; }
  try {
    const { result } = await wx.cloud.callFunction({ name: users.USER_SERVICE_FUNCTION, data: { action, ...data, ...auth } });
    if (key !== sessionKey()) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    if (!result?.success) {
      if (!auth?.sessionToken || auth.sessionToken === users.cloudSession?.()?.sessionToken) users.rejectSession?.(result?.code);
      if (/NOT_FOUND|FORBIDDEN|BLOCKED/.test(result?.code || '')) {
        display.clear(undefined, 'stories'); cachedGroups = null; cachedAt = 0; emitChange();
      }
      // 云函数更新前返回的旧文案也统一显示为时刻。
      const message = String(result?.message || '时刻服务暂不可用，请重试').replace(/快拍/g, '时刻');
      throw Object.assign(new Error(message), { code: result?.code || 'SERVICE_ERROR' });
    }
    if (mutation) display.clear(undefined, 'stories');
    return result.square || result;
  } finally {
    if (mutation && key === cachedKey && key === sessionKey()) { mutations--; revision++; }
  }
}

function sortGroups(groups) {
  return groups
    .map(g => ({
      ...g,
      items: Array.isArray(g.items) ? g.items.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : [],
    }))
    .sort((a, b) => {
      if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return (b.latestAt || 0) - (a.latestAt || 0);
    });
}

async function list(force = false) {
  const key = ensureSession();
  const user = users.getCachedUser();
  if (!user) return [];
  if (!force && cachedGroups && Date.now() - cachedAt < FRESH_MS) {
    return cached();
  }
  if (inFlight) return inFlight;
  const started = revision, epoch = display.revision();
  const req = callStory('listStories').then(res => {
    if (sessionKey() !== key) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    if (started !== revision || mutations) return cached() || [];
    const groups = sortGroups(Array.isArray(res.groups) ? res.groups : []);
    cachedGroups = groups;
    cachedAt = Date.now();
    const visible = cached();
    if (epoch === display.revision()) display.write(user._id, 'stories', 'groups', visible, 3600000);
    return visible;
  }).finally(() => {
    if (inFlight === req) inFlight = null;
  });
  inFlight = req;
  return req;
}

function insertStoryLocal(user, story) {
  const groups = (cachedGroups || []).map(g => ({ ...g, items: g.items.slice() }));
  let own = groups.find(g => g.isOwn);
  if (!own) {
    own = {
      authorId: user._id,
      accountId: user.accountId || '',
      author: {
        nickname: user.nickname || '我',
        avatarFileID: user.avatarFileID || '',
        accountId: user.accountId || '',
        verified: user.role === 'student' && user.certificationStatus === 'approved',
        officialVerified: user.officialVerified === true,
      },
      isOwn: true,
      latestAt: story.createdAt,
      hasUnseen: false,
      items: [story],
    };
    groups.unshift(own);
  } else {
    own.items = [story, ...own.items.filter(item => item._id !== story._id)];
    own.latestAt = Math.max(own.latestAt || 0, story.createdAt || 0);
  }
  cachedGroups = sortGroups(groups);
  cachedAt = Date.now();
  emitChange();
}

function replaceStoryLocal(tempId, realStory) {
  if (!cachedGroups) return;
  let replaced = false;
  const next = cachedGroups.map(group => {
    if (!group.isOwn) return group;
    const items = group.items.map(item => {
      if (item._id === tempId) {
        replaced = true;
        return realStory;
      }
      return item;
    });
    return { ...group, items, latestAt: items[0] ? items[0].createdAt : group.latestAt };
  });
  if (replaced) {
    cachedGroups = sortGroups(next);
    cachedAt = Date.now();
    emitChange();
  }
}

async function publish(localImage, caption = '') {
  const key = ensureSession();
  const user = users.getCachedUser();
  if (!user) {
    const err = new Error('请先登录后发布时刻');
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  const video = localImage.type === 'mp4';
  const files = video && localImage.poster ? [localImage, localImage.poster] : [localImage];
  const [fileID, poster] = await media.uploadImages(files, undefined, undefined, video);
  const sameSession = () => { if (sessionKey() !== key) throw new Error('登录状态已变更'); };
  sameSession();
  const requestId = localImage.key;
  const item = { type: 'video', fileID, ...(poster ? { poster } : {}) };
  if (video) await require('./square').prepareVideos(requestId, [item], true);
  sameSession();
  const res = await callStory('publishStory', { ...(video ? { media: item } : { imageFileID: fileID }), caption, requestId });
  sameSession();
  if (res.story) void media.discardUploads([fileID, poster].filter(Boolean));
  const story = res.story;
  if (story) {
    insertStoryLocal(user, story);
  } else {
    invalidate();
  }
  return story;
}

function publishOptimistic(localImage, caption = '') {
  const key = ensureSession();
  const user = users.getCachedUser();
  if (!user) {
    const err = new Error('请先登录后发布时刻');
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  const now = Date.now();
  const tempId = `st_local_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const optimistic = {
    _id: tempId,
    imageFileID: localImage.path,
    caption: (caption || '').trim(),
    createdAt: now,
    viewCount: 0,
    likeCount: 0,
    viewed: true,
    liked: false,
    isOwn: true,
    pending: true,
  };
  insertStoryLocal(user, optimistic);

  const task = (async () => {
    try {
      const uploaded = await media.uploadImages([localImage], undefined, undefined, false);
      const imageFileID = uploaded && uploaded[0];
      if (!imageFileID) throw new Error('图片上传失败，请重试');
      if (sessionKey() !== key) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
      const requestId = `st_${now}_${Math.random().toString(36).slice(2, 10)}`;
      const res = await callStory('publishStory', { imageFileID, caption, requestId });
      if (sessionKey() !== key) return res.story;
      if (res && res.story) {
        replaceStoryLocal(tempId, res.story);
      } else {
        removeLocal(tempId);
        emitChange();
        invalidate();
      }
      return res && res.story;
    } catch (err) {
      if (sessionKey() === key) {
        removeLocal(tempId);
        emitChange();
      }
      if (sessionKey() === key && typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
        showAppToast({ title: (err && err.message) || '时刻发布失败，请重试', icon: 'none' });
      }
      throw err;
    }
  })();

  task.catch(() => {});
  return { tempId, promise: task };
}

function markViewedLocal(storyId) {
  if (!cachedGroups) return;
  let changed = false;
  const next = cachedGroups.map(group => {
    let touched = false;
    const items = group.items.map(item => {
      if (item._id === storyId && !item.viewed) {
        touched = true;
        changed = true;
        return { ...item, viewed: true };
      }
      return item;
    });
    if (!touched) return group;
    return { ...group, items, hasUnseen: items.some(i => !i.viewed) };
  });
  if (changed) cachedGroups = sortGroups(next);
}

async function markViewed(storyId) {
  if (!users.getCachedUser() || !storyId) return;
  ensureSession();
  markViewedLocal(storyId);
  if (String(storyId).startsWith('st_local_')) return;
  try {
    await callStory('markStoryViewed', { storyId });
  } catch (_) {}
}

function setLikedLocal(storyId, active, likeCount) {
  ensureSession();
  if (!cachedGroups) return;
  cachedGroups = cachedGroups.map(group => ({
    ...group,
    items: group.items.map(item =>
      item._id === storyId
        ? { ...item, liked: active, ...(Number.isFinite(likeCount) ? { likeCount } : {}) }
        : item
    ),
  }));
}

async function toggleLike(storyId, active) {
  const key = ensureSession();
  const res = await callStory('toggleStoryLike', { storyId, active });
  if (sessionKey() === key) setLikedLocal(storyId, res.liked, res.likeCount);
  return res;
}

function removeLocal(storyId) {
  if (!cachedGroups) return;
  const next = [];
  for (const group of cachedGroups) {
    const items = group.items.filter(item => item._id !== storyId);
    if (items.length) {
      next.push({
        ...group,
        items,
        latestAt: items[0].createdAt,
        hasUnseen: items.some(i => !i.viewed),
      });
    }
  }
  cachedGroups = sortGroups(next);
}

async function remove(storyId) {
  requireStoryUser();
  const key = ensureSession();
  const prev = cachedGroups;
  removeLocal(storyId);
  try {
    await callStory('deleteStory', { storyId });
  } catch (err) {
    if (sessionKey() === key) cachedGroups = prev;
    throw err;
  }
}

async function listViewers(storyId) {
  const res = await callStory('listStoryViewers', { storyId });
  return Array.isArray(res.viewers) ? res.viewers : [];
}

function relativeTime(ts) {
  const diff = Math.max(0, Date.now() - (Number(ts) || 0));
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  return `${hours}小时前`;
}

module.exports = {
  cached,
  invalidate,
  onChange,
  list,
  publish,
  publishOptimistic,
  markViewed,
  markViewedLocal,
  setLikedLocal,
  toggleLike,
  remove,
  listViewers,
  relativeTime,
};
