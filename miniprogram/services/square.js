const display = require('./display-cache');
const users = require('./user');
const { campusMediaPath, campusSchool } = require('../utils/campus');
const { clearCampusSizes } = require('../utils/post-image-layout');
const { projectComment, reactComment } = require('../utils/comment-state');
const { newestComments, oldestComments, hottestComments } = require('../utils/comment-order');
const TTL = 60000;
let ownStats = null, statsRevision = 0;
const ownStatsListeners = new Set();
let ownHistory = null, historyRevision = 0;
let bookmarkFoldersCache = null, bookmarkFoldersRevision = 0;
const campusHistories = new Map(), campusStats = new Map();
let campusStatsRevision = 0;
let campusPin = null;
const campusFeeds = new Map(), campusPostIds = new Set(), campusMedia = new Map();
let campusPublication = null, campusFeedRevision = 0;
const campusFolderCache = new Map(), campusFolderRevisions = new Map();
const historyListeners = new Set();
function subscribeHistory(listener) { historyListeners.add(listener); return () => historyListeners.delete(listener); }
function historyChanged(invalidate = false) {
  if (invalidate) {
    historyRevision++;
    if (ownHistory) ownHistory.time = 0;
    for (const cache of [publicHistories, campusHistories]) for (const entry of cache.values()) entry.time = 0;
  }
  for (const listener of historyListeners) { try { listener({ invalidated: invalidate }); } catch (error) { /* 展示不影响保存。 */ } }
}
let owner, generation = 0, feed = null, ownFeed = null, albumFeed = null, mutation = 0, removals = 0, published = false;
const profileFeeds = new Map();
const searchFeeds = new Map();
const newsFeeds = new Map();
const newsTranslations = new Map();
const followStates = new Map(), followProfiles = new Map(), followWrites = new Map(), followListeners = new Set();
let followRevision = 0, followingFeed = null, followWorker = null;
const publicContent = new Map(), publicHistories = new Map(), publicEpoch = new Map();
const profileVideos = new Map();
let videosRevision = 0;
const unavailablePublicAccounts = new Set();
const blockedAccounts = new Set();
const blockWrites = new Map();
let blockRevision = 0;
let blockedUsers = null, blockedUsersRevision = 0;
function invalidatePublicContent(accountId) {
  publicEpoch.set(accountId, (publicEpoch.get(accountId) || 0) + 1); historyRevision++;
  for (const key of publicContent.keys()) if (key.startsWith(accountId + ':') || key.startsWith('campus:' + accountId + ':')) publicContent.delete(key);
  publicHistories.delete(accountId);
  campusHistories.delete(accountId);
  campusStats.delete(accountId);
  profileVideos.delete(accountId);
  profileVideos.delete('campus:' + accountId);
}
function clearPublicAccount(accountId) {
  unavailablePublicAccounts.add(accountId);
  invalidatePublicContent(accountId);
  for (const [key, cached] of searchFeeds) if (cached.value.accountId === accountId) searchFeeds.delete(key);
}
function isBlocked(accountId) { session(); return blockedAccounts.has(accountId); }
function visiblePostSources(row) {
  if (row.repostPostId && (deleted.has(row.repostPostId) || blockedAccounts.has(row.repostAuthorAccountId))) {
    return row.repostUnavailable ? row : { ...row, repostUnavailable: true, content: '', fullContent: '', images: [], media: [], quote: null, truncated: false };
  }
  const quote = removedQuote(row.quote);
  return quote === row.quote ? row : { ...row, quote };
}
function visiblePosts(rows) {
  session();
  return rows.filter(row => !deleted.has(row._id) && !blockedAccounts.has(row.author?.accountId)).map(visiblePostSources);
}
function rememberBlock(accountId, blocked) {
  session();
  if (blockedAccounts.has(accountId) === blocked) return;
  if (blocked) blockedAccounts.add(accountId); else blockedAccounts.delete(accountId);
  blockRevision++;
  display.clear(undefined, 'square');
  display.clear(undefined, 'profile');
  display.clear(undefined, 'stories');
  invalidatePublicContent(accountId);
  if (feed) { feed.value.items = visiblePosts(feed.value.items); feed.time = 0; }
  if (followingFeed) { followingFeed.value.items = visiblePosts(followingFeed.value.items); followingFeed.time = 0; }
  for (const cached of searchFeeds.values()) if (cached.value.kind !== 'users') {
    cached.value.items = visiblePosts(cached.value.items); cached.time = 0;
  }
  for (const [id, post] of posts) {
    if (post.author?.accountId === accountId) { postTimes.delete(id); replies.delete(id); hotReplies.delete(id); }
    else if (post.quote || post.repostAuthorAccountId === accountId) {
      const visible = visiblePostSources(post);
      if (visible !== post) updatePost(visible);
      postTimes.delete(id);
    }
  }
}
function setBlock(accountId, blocked) {
  session();
  if (blockWrites.has(accountId)) return blockWrites.get(accountId);
  const version = generation, followWrite = followWrites.get(accountId);
  const saving = (async () => {
    if (followWrite) await followWrite.promise.catch(() => {});
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    return saveBlock(accountId, blocked);
  })().finally(() => { if (blockWrites.get(accountId) === saving) blockWrites.delete(accountId); });
  blockWrites.set(accountId, saving);
  return saving;
}
async function saveBlock(accountId, blocked) {
  const result = await call('setSquareBlock', { accountId, blocked }, true);
  if (result.blocked !== blocked || result.state?.accountId !== accountId || result.profile?.accountId !== accountId ||
      result.viewer?.accountId !== users.getCachedUser()?.accountId) throw new Error('拉黑状态确认失败，请刷新后重试');
  saveFollowState(result.state); saveFollowProfile(result.profile); saveFollowProfile(result.viewer);
  rememberBlock(accountId, blocked);
  blockedUsersRevision++;
  if (blockedUsers) {
    blockedUsers.time = 0;
    if (!blocked) blockedUsers.value = { ...blockedUsers.value, items: blockedUsers.value.items.filter(row => row.accountId !== accountId) };
  }
  users.invalidatePublicProfile?.(accountId);
  emitFollow(accountId);
  return result;
}
function cachedBlockedUsers() {
  session();
  return blockedUsers?.value || null;
}
function getBlockedUsers({ more = false, force = false } = {}) {
  const cached = cachedBlockedUsers();
  const revision = blockedUsersRevision;
  const current = blockedUsers?.revision === revision;
  const cursor = more && current ? cached.nextCursor : '';
  if (more && current && !cursor) return Promise.resolve(cached);
  if (!force && !more && current && Date.now() - blockedUsers.time < TTL) return Promise.resolve(cached);
  return merged(`blocked-users:${revision}:${cursor}`, async () => {
    const result = await call('listSquareBlockedUsers', { cursor }, true);
    session();
    if (revision !== blockedUsersRevision) throw Object.assign(new Error('黑名单已更新，请重试'), { code: 'BLOCK_CHANGED' });
    if (!Array.isArray(result.items) || typeof result.hasMore !== 'boolean' || typeof result.nextCursor !== 'string' ||
        result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error('黑名单读取失败，请重试');
    if (cursor && blockedUsers?.value !== cached) return cachedBlockedUsers();
    const items = [...new Map([...(cursor ? cached.items : []), ...result.items].map(row => [row.accountId, row])).values()];
    blockedUsers = { time: Date.now(), revision, value: { items, hasMore: result.hasMore, nextCursor: result.nextCursor } };
    return blockedUsers.value;
  });
}
let profilePin = null, pinRevision = 0, pinWrite = null;
function orderProfileItems(items, pinnedPostId) {
  const time = row => new Date(row.createdAt && row.createdAt.$date || row.createdAt).getTime() || 0;
  return items.slice().sort((a, b) => Number(b._id === pinnedPostId) - Number(a._id === pinnedPostId) || time(b) - time(a) || b._id.localeCompare(a._id));
}
function cachedProfilePin(scope = 'square') { session(); return scope === 'campus' ? campusPin : profilePin; }
function saveProfilePin(value) {
  if (typeof value.pinnedPostId !== 'string' || !Number.isSafeInteger(value.pinVersion) || value.pinVersion < 0) throw new Error('置顶状态暂不可用，请更新云函数');
  if (profilePin && profilePin.pinVersion > value.pinVersion) return;
  profilePin = { pinnedPostId: value.pinnedPostId, pinVersion: value.pinVersion };
  const cached = profileFeeds.get('posts');
  if (cached) Object.assign(cached.value, profilePin, { items: orderProfileItems(cached.value.items, profilePin.pinnedPostId) });
}
const posts = new Map(), postTimes = new Map(), replies = new Map(), pending = new Map(), revisions = new Map();
const hotReplies = new Map();
const deleted = new Set();
const likeWrites = new Map(), bookmarkWrites = new Map(), pollWrites = new Map(), postListeners = new Set();
let pollNotificationsCache = null, pollNotificationsRevision = 0;
const children = new Map(), comments = new Map(), commentVersions = new Map();
const commentWrites = new Map(), commentListeners = new Set();
const aiWrites = new Map(), aiListeners = new Set();
const deletedComments = new Set();
let commentRemovals = 0;
const commentGone = row => deletedComments.has(row._id) || row.rootId && deletedComments.has(row.rootId);
function subscribeAI(listener) { aiListeners.add(listener); return () => aiListeners.delete(listener); }
function session() {
  const current = users.getCachedUser();
  const key = [current?._id || 'guest', users.getSessionVersion(), campusSchool(current)].join(':');
  if (key === owner) return key;

  bookmarkWrites.clear();
  bookmarkFoldersCache = null;
  bookmarkFoldersRevision++;
  campusFolderCache.clear();
  campusFeeds.clear();
  campusHistories.clear();
  campusStats.clear();
  campusStatsRevision++;
  campusPin = null;
  campusMedia.clear();
  clearCampusSizes();
  campusPostIds.clear();
  campusPublication = null;
  campusFolderRevisions.clear();
  blockedAccounts.clear();
  blockWrites.clear();
  blockRevision++;
  blockedUsers = null;
  blockedUsersRevision++;

  ownHistory = null;
  historyRevision++;
  profilePin = null;
  pinRevision++;
  pinWrite = null;
  newsFeeds.clear();
  newsTranslations.clear();
  profileVideos.clear();
  videosRevision++;

  for (const write of followWrites.values()) {
    write.reject(Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' }));
  }
  followWorker = null;
  followStates.clear();
  followProfiles.clear();
  followWrites.clear();
  followRevision++;
  followingFeed = null;

  owner = key;
  generation += 1;
  searchFeeds.clear();
  profileFeeds.clear();
  publicContent.clear();
  publicHistories.clear();
  publicEpoch.clear();
  unavailablePublicAccounts.clear();
  ownStats = null;
  statsRevision += 1;
  feed = null;
  ownFeed = null;
  albumFeed = null;
  published = false;
  posts.clear();
  postTimes.clear();
  replies.clear();
  hotReplies.clear();
  children.clear();
  comments.clear();
  commentVersions.clear();
  commentWrites.clear();
  aiWrites.clear();
  pending.clear();
  revisions.clear();
  deleted.clear();
  deletedComments.clear();
  commentRemovals = 0;
  likeWrites.clear();
  pollWrites.clear();
  pollNotificationsCache = null;
  pollNotificationsRevision++;
  return key;
}
function subscribeFollow(listener) { followListeners.add(listener); return () => followListeners.delete(listener); }
function cachedFollowState(accountId) {
  session();
  return projectedFollowState(accountId);
}
// 仅在同一次同步读取中复用会话。跨 await 后重新校验，不能复用旧账号的 Map。
function projectedFollowState(accountId) {
  const confirmed = followStates.get(accountId)?.value || null, write = followWrites.get(accountId);
  if (blockedAccounts.has(accountId)) return { ...(confirmed || { accountId, version: 0 }), following: false };
  return write ? { ...(confirmed || { accountId, version: 0 }), following: write.desired, pending: true } : confirmed;
}
function followSnapshot(ids) {
  session();
  const states = new Map(), now = Date.now();
  let stale = false;
  for (const id of new Set(ids)) {
    if (!/^[1-9][0-9]{7}$/.test(id || '')) continue;
    const state = projectedFollowState(id);
    if (state) states.set(id, state);
    if (!followWrites.has(id) && (!state || now - (followStates.get(id)?.time || 0) >= TTL)) stale = true;
  }
  return { states, stale };
}
function cachedFollowProfile(accountId) {
  session(); const cached = restoreEntry(followProfiles, accountId, 'relation:' + accountId);
  if (!cached) return null;
  const value = { ...cached.value }, viewer = users.getCachedUser();
  for (const [id, write] of followWrites) {
    if (!write.confirmed || write.confirmed.following === write.desired) continue;
    const delta = write.desired ? 1 : -1;
    if (viewer && accountId === viewer.accountId) value.followingCount = Math.max(0, value.followingCount + delta);
    if (accountId === id) value.followerCount = Math.max(0, value.followerCount + delta);
  }
  const state = cachedFollowState(accountId);
  if (state && typeof value.following === 'boolean') { value.following = state.following; value.pending = Boolean(state.pending); }
  return value;
}
function emitFollow(accountId, { rollback = false } = {}) {
  followRevision++;
  if (followingFeed) followingFeed.time = 0;
  const state = cachedFollowState(accountId), event = { ...(state || { accountId, following: false, version: 0 }), pending: Boolean(state?.pending), rollback, changed: true };
  for (const listener of followListeners) { try { listener(event); } catch (error) { /* 展示不阻断后台保存。 */ } }
}
function saveFollowState(value) {
  if (!value || !/^[1-9][0-9]{7}$/.test(value.accountId || '') || typeof value.following !== 'boolean' || !Number.isSafeInteger(value.version) || value.version < 0) throw new Error('关注服务需要更新，请部署 userService');
  const old = followStates.get(value.accountId);
  if (!old || value.version >= old.value.version) followStates.set(value.accountId, { value, time: Date.now() });
}
function saveFollowProfile(value) {
  if (!value || !/^[1-9][0-9]{7}$/.test(value.accountId || '') || !['followingCount', 'followerCount', 'version'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0)) throw new Error('关注统计暂不可用');
  const old = followProfiles.get(value.accountId);
  if (!old || value.version >= old.value.version) {
    followProfiles.set(value.accountId, { value, time: Date.now() });
    display.writeLater(displayOwner(), 'square', 'relation:' + value.accountId, value, 6 * 3600000);
  }
  if (typeof value.following === 'boolean') saveFollowState({ accountId: value.accountId, following: value.following, version: value.relationVersion });
}
function getFollowProfile(accountId, { force = false } = {}) {
  session(); const user = users.getCachedUser();
  if (!user) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  const id = accountId || user.accountId, cached = followProfiles.get(id), revision = followRevision;
  if (followWrites.size) return cached ? Promise.resolve(cachedFollowProfile(id)) : Promise.reject(Object.assign(new Error('关注状态正在保存'), { code: 'FOLLOW_PENDING' }));
  if (!force && cached && Date.now() - cached.time < TTL) return Promise.resolve(cachedFollowProfile(id));
  return merged(`follow-profile:${id}:${revision}`, async () => {
    const result = await call('getSquareFollowProfile', { accountId: id }, true);
    if (result.profile?.accountId !== id) throw new Error('关注统计暂不可用');
    if (followWrites.size || revision !== followRevision) {
      const latest = cachedFollowProfile(id);
      if (latest) return latest;
      throw Object.assign(new Error('关注状态正在更新'), { code: 'FOLLOW_PENDING' });
    }
    saveFollowProfile(result.profile); return cachedFollowProfile(id);
  });
}
function getFollowStates(ids, { force = false } = {}) {
  session(); if (!users.getCachedUser()) return Promise.resolve([]);
  const unique = [...new Set(ids)].filter(id => /^[1-9][0-9]{7}$/.test(id || ''));
  const missing = unique.filter(id => !followWrites.has(id) && (force || !followStates.has(id) || Date.now() - followStates.get(id).time >= TTL)), revision = followRevision, version = generation;
  return Promise.all(Array.from({ length: Math.ceil(missing.length / 50) }, (_, n) => {
    const batch = missing.slice(n * 50, n * 50 + 50).sort();
    return merged(`follow-states:${batch.join(',')}:${revision}`, async () => {
      const result = await call('getSquareFollowStates', { accountIds: batch }, true);
      if (!Array.isArray(result.items) || result.items.length !== batch.length || new Set(result.items.map(item => item.accountId)).size !== batch.length || result.items.some(item => !batch.includes(item.accountId))) throw new Error('关注状态暂不可用');
      if (revision === followRevision) result.items.forEach(item => { if (!followWrites.has(item.accountId)) saveFollowState(item); });
    });
  })).then(() => {
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    return unique.map(projectedFollowState).filter(Boolean);
  });
}
function setFollow(accountId, following) {
  session(); const viewer = users.getCachedUser();
  if (!viewer) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  if (!/^[1-9][0-9]{7}$/.test(accountId || '') || typeof following !== 'boolean' || accountId === viewer.accountId) return Promise.reject(new Error('关注参数不正确'));
  if (blockWrites.has(accountId)) return Promise.reject(new Error('拉黑状态正在更新，请稍后重试'));
  if (following && blockedAccounts.has(accountId)) return Promise.reject(Object.assign(new Error('解除拉黑后才能关注该用户'), { code: 'USER_BLOCKED' }));
  let write = followWrites.get(accountId);
  if (write) {
    if (write.desired !== following) { write.desired = following; emitFollow(accountId); }
    return write.promise;
  }
  write = { desired: following, confirmed: followStates.get(accountId)?.value || null, generation, resolve: null, reject: null };
  write.promise = new Promise((resolve, reject) => { write.resolve = resolve; write.reject = reject; });
  followWrites.set(accountId, write);
  emitFollow(accountId);
  drainFollowWrites();
  return write.promise;
}
async function drainFollowWrites() {
  if (followWorker) return;
  const worker = { generation }; followWorker = worker;
  try {
    // 同一会话串行保存，单个目标随时合并为最新意图；所有入口同步使用乐观投影。
    while (followWorker === worker && worker.generation === generation && followWrites.size) {
      const [accountId, write] = followWrites.entries().next().value, target = write.desired;
      try {
        const result = await call('setSquareFollow', { accountId, following: target }, true);
        if (followWorker !== worker || followWrites.get(accountId) !== write) continue;
        if (result.state?.accountId !== accountId || result.state.following !== target || result.profile?.accountId !== accountId || result.viewer?.accountId !== users.getCachedUser()?.accountId) throw new Error('关注状态确认失败，请刷新后重试');
        saveFollowState(result.state); saveFollowProfile(result.profile); saveFollowProfile(result.viewer);
        write.confirmed = followStates.get(accountId).value;
        if (write.desired === target) {
          followWrites.delete(accountId);
          if (!target && followingFeed) followingFeed.value.items = followingFeed.value.items.filter(post => post.author.accountId !== accountId);
          emitFollow(accountId); write.resolve(cachedFollowState(accountId));
        } else emitFollow(accountId);
      } catch (error) {
        session();
        if (followWorker !== worker || followWrites.get(accountId) !== write) continue;
        // 已被反向点击替代的失败不打断后续意图，下一次只保存用户最新选择。
        if (write.desired !== target && error.code !== 'SESSION_CHANGED') continue;
        followWrites.delete(accountId); emitFollow(accountId, { rollback: true }); write.reject(error);
      }
    }
  } finally { if (followWorker === worker) followWorker = null; }
}
function projectFollowing(cached) {
  if (!cached) return null;
  const { value: result, revision } = cached;
  const stale = revision !== followRevision || followWrites.size > 0;
  return { ...result, ...(stale ? { hasMore: false, nextCursor: '' } : {}), items: result.items.filter(post => {
    const write = followWrites.get(post.author.accountId);
    return !blockedAccounts.has(post.author.accountId) && (!write || write.desired);
  }) };
}
function cachedFollowingFeed() { session(); if (!followingFeed) { followingFeed = savedEntry('following'); if (followingFeed) followingFeed.revision = followRevision; } return projectFollowing(followingFeed); }
function listFollowing({ force = false, cursor = '', reading = false } = {}) {
  session(); const revision = followRevision, before = new Map(revisions), removed = removals;
  if (!force && !cursor && followingFeed && Date.now() - followingFeed.time < TTL) return Promise.resolve(projectFollowing(followingFeed));
  return readDisplay('following', `following-feed:${cursor}:${revision}`, async () => {
    const result = await call('listSquareFollowing', { cursor }, true);
    if (revision !== followRevision || removed !== removals) throw Object.assign(new Error('关注动态已更新，请刷新'), { code: 'FOLLOW_CHANGED' });
    if (!Array.isArray(result.items) || typeof result.hasMore !== 'boolean' || typeof result.nextCursor !== 'string' || result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error('关注动态暂不可用');
    const rows = result.items.filter(post => !deleted.has(post._id)).map(post => pendingReactions(before.get(post._id) !== revisions.get(post._id) && posts.has(post._id) ? previewPost(posts.get(post._id)) : post));
    const items = [...new Map([...(cursor && followingFeed ? followingFeed.value.items : []), ...rows].map(post => [post._id, post])).values()];
    const saved = { time: Date.now(), revision, value: { ...result, items } };
    if (!force && !cursor && followingFeed?.time && followingFeed.revision === revision) resumeFeed(followingFeed, saved, reading);
    followingFeed = saved;
    for (const post of rows) cacheCompletePost(post);
    return projectFollowing(followingFeed);
  });
}

function cachedOwnStats() { session(); ownStats ||= savedEntry('stats'); return ownStats && ownStats.value; }
function subscribeOwnStats(listener) { ownStatsListeners.add(listener); return () => ownStatsListeners.delete(listener); }
function invalidateOwnStats() {
  statsRevision += 1;
  if (ownStats) ownStats.time = 0;
  notifyStats('square');
}
function invalidateCampusStats() {
  campusStatsRevision++;
  campusStats.clear();
  notifyStats('campus');
}
function notifyStats(scope) {
  for (const listener of ownStatsListeners) {
    try { listener(scope); } catch (error) { /* 展示刷新不影响已确认操作。 */ }
  }
}
function getOwnStats({ force = false } = {}) {
  session();
  if (!users.getCachedUser()) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  if (!force && ownStats && Date.now() - ownStats.time < TTL) return Promise.resolve(ownStats.value);
  const revision = statsRevision;
  return readDisplay('stats', `own-stats:${revision}`, async () => {
    const result = await call('getSquareOwnStats', {}, true);
    if (revision !== statsRevision) throw Object.assign(new Error('获赞数据已更新，请重试'), { code: 'STATS_CHANGED' });
    if (!Number.isSafeInteger(result.receivedLikes) || result.receivedLikes < 0) throw new Error('获赞数据暂不可用');
    ownStats = { time: Date.now(), value: { receivedLikes: result.receivedLikes } };
    return ownStats.value;
  });
}
function cachedFeed() { session(); feed ||= savedEntry('feed'); return feed && feed.value; }
function isFeedFresh(tab) {
  session();
  const entry = tab === 'following' ? followingFeed : feed;
  return Boolean(entry && entry.time && Date.now() - entry.time < TTL &&
    (tab !== 'following' || entry.revision === followRevision));
}
function cachedAlbum() { session(); albumFeed ||= savedEntry('album'); return albumFeed && albumFeed.value; }
function ownCache(postType) { return postType === 'all' ? ownFeed : profileFeeds.get(postType); }
function ownMatches(post, postType) { return postType === 'all' || postType === (post.repostPostId ? 'reposts' : post.quotePostId ? 'quotes' : 'posts'); }
function cachedOwnFeed(postType = 'all') {
  session();
  let cached = ownCache(postType) || savedEntry('own:' + postType);
  if (cached && !ownCache(postType)) { if (postType === 'all') ownFeed = cached; else profileFeeds.set(postType, cached); }
  if (!cached && (ownFeed || feed)) {
    const user = users.getCachedUser(), source = ownFeed || feed;
    const items = user && user.accountId ? source.value.items.filter(post => post.author.accountId === user.accountId && ownMatches(post, postType)) : [];
    if (items.length) {
      cached = { time: 0, value: { items, hasMore: true, nextOffset: 0 } };
      if (postType === 'all') ownFeed = cached; else profileFeeds.set(postType, cached);
    }
  }
  if (!cached) return null;
  cached.value.items = visiblePosts(cached.value.items.map(post => posts.has(post._id) ? previewPost(posts.get(post._id)) : post));
  if (postType === 'posts' && profilePin) Object.assign(cached.value, profilePin, { items: orderProfileItems(cached.value.items, profilePin.pinnedPostId) });
  return cached.value;
}
function cachedPost(id) {
  session();
  if (!deleted.has(id) && !posts.has(id)) { const saved = snapshot('post:' + id); if (saved) posts.set(id, saved); }
  const post = posts.get(id) || feed?.value.items.find(item => item._id === id);
  return post ? visiblePosts([post])[0] || null : null;
}
function cachedCommentList(store, id, rootId = '') {
  session();
  if (deleted.has(id) || deletedComments.has(rootId)) return null;
  const key = rootId ? id + ':' + rootId : id;
  if (!campusPostIds.has(id) && !store.has(key)) {
    const saved = snapshot('comments:' + key);
    if (saved && Array.isArray(saved.items)) {
      saved.time = 0;
      saved.items = saved.items.filter(row => !commentGone(row));
      for (const row of saved.items) if (!comments.has(row._id)) comments.set(row._id, row);
      store.set(key, saved);
    }
  }
  return store.get(key) || null;
}
function cachedReplies(id, sort = 'latest') {
  if (sort !== 'hot') return cachedCommentList(replies, id);
  session();
  return deleted.has(id) ? null : hotReplies.get(id) || null;
}
function cachedOwnReplies(scope = 'square') {
  session();
  if (scope === 'campus') return campusHistories.get('')?.value || null;
  ownHistory ||= savedEntry('history:'); return ownHistory && ownHistory.value;
}
function listOwnReplies({ cursor = '', force = false, profileAccountId = '', scope = 'square' } = {}) {
  session();
  const campus = scope === 'campus';
  const lookup = () => campus ? campusHistories.get(profileAccountId) : profileAccountId ? publicHistories.get(profileAccountId) : ownHistory;
  const cached = lookup();
  if (!force && !cursor && cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.value);
  const revision = historyRevision;
  return readDisplay(campus ? '' : 'history:' + profileAccountId, `own-replies:${scope}:${profileAccountId || 'self'}:${cursor}:${revision}`, async () => {
    const versions = new Map(commentVersions);
    let result;
    try { result = await call('listSquareOwnReplies', { cursor, ...(profileAccountId ? { profileAccountId } : {}), ...(campus ? { scope, schoolId: campusBookmarkSchool() } : {}) }, true); }
    catch (error) { if (profileAccountId && error.code === 'PROFILE_NOT_FOUND') clearPublicAccount(profileAccountId); throw error; }
    if (revision !== historyRevision) throw Object.assign(new Error('回复记录已更新，请重试'), { code: 'HISTORY_CHANGED' });
    if (profileAccountId && result.profileAccountId !== profileAccountId) throw new Error('个人回复服务需要更新');
    const previous = lookup();
    if ((result.scope === 'campus') !== campus) throw new Error('回复记录暂不可用');
    if (!Array.isArray(result.items) || typeof result.hasMore !== 'boolean' || typeof result.nextCursor !== 'string' ||
      result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error('回复记录暂不可用');
    if (campus) for (const item of result.items) if (item.scope === 'campus' && item.postId) rememberCampus({ _id: item.postId });
    const rows = result.items.filter(item => (item.scope === 'campus') === campus && item.reply && item._id === item.reply._id && !deleted.has(item.postId) && !commentGone(item.reply)).map(item => {
      const current = comments.get(item._id);
      let reply = pendingComment(current && versions.get(item._id) !== commentVersions.get(item._id) ? current : item.reply);
      const blocked = Boolean(item.reply.hiddenByAncestor) || [...(reply.ancestorIds || []), reply.rootId].filter(Boolean).some(key => comments.get(key)?.folded);
      if (blocked) reply = { ...reply, content: '', images: [], folded: true, hiddenByAncestor: true };
      // 上文折叠是历史展示投影，不能伪装成本条评论自己的心碎状态写回共享缓存。
      if (!reply.hiddenByAncestor) saveComment(reply);
      const parent = comments.get(item.context._id);
      const context = blocked ? { folded: true, content: '', imageCount: 0 } : parent ? { ...item.context,
        folded: Boolean(parent.folded), content: parent.folded ? '' : Array.from(parent.content || '').slice(0, 100).join(''), imageCount: parent.folded ? 0 : (parent.images || []).length } : item.context;
      return { ...item, reply, context };
    });
    const items = [...new Map([...(cursor && previous ? previous.value.items : []), ...rows].map(item => [item._id, item])).values()]
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    const saved = { time: Date.now(), value: { ...result, items } };
    if (campus) {
      campusHistories.set(profileAccountId, saved);
      if (campusHistories.size > 32) campusHistories.delete(campusHistories.keys().next().value);
    } else if (profileAccountId) { unavailablePublicAccounts.delete(profileAccountId); publicHistories.set(profileAccountId, saved); if (publicHistories.size > 32) publicHistories.delete(publicHistories.keys().next().value); } else ownHistory = saved;
    return saved.value;
  });
}
async function replyContext(id, replyId) {
  session(); unavailable(id);
  const revision = commentRemovals, versions = new Map(commentVersions);
  const result = await merged(`reply-context:${id}:${replyId}:${revision}`, () => call('getSquareReplyContext', { postId: id, replyId }, true));
  unavailable(id);
  if (revision !== commentRemovals || !result.root || commentGone(result.root) || deletedComments.has(replyId)) throw new Error('评论已更新，请重试');
  const project = row => pendingComment(versions.get(row._id) !== commentVersions.get(row._id) && comments.has(row._id) ? comments.get(row._id) : row);
  return { ...result, root: project(result.root), items: result.items.filter(row => !commentGone(row)).map(project) };
}
function replyWindow(id, rootId, { offset = 0 } = {}) {
  session();
  const revision = commentRemovals, versions = new Map(commentVersions);
  return merged(`reply-window:${id}:${rootId}:${offset}:${revision}`, async () => {
    unavailable(id);
    const result = await call('listSquareReplyChildren', { postId: id, rootId, offset });
    unavailable(id);
    if (revision !== commentRemovals || deletedComments.has(rootId)) throw new Error('评论已更新，请重试');
    return { ...result, items: result.items.filter(row => !commentGone(row)).map(row =>
      pendingComment(versions.get(row._id) !== commentVersions.get(row._id) && comments.has(row._id) ? comments.get(row._id) : row)) };
  });
}
function cachedChildren(id, rootId) { return cachedCommentList(children, id, rootId); }
function cachedComment(id) { session(); return comments.get(id) || null; }
function subscribeComment(listener) { commentListeners.add(listener); return () => commentListeners.delete(listener); }
function saveComment(row, changed = false, notify = false) {
  if (commentGone(row)) return;
  comments.set(row._id, row);
  if (changed) commentVersions.set(row._id, ++mutation);
  for (const list of [...replies.values(), ...children.values()]) list.items = list.items.map(item => item._id === row._id ? row : item);
  for (const ranked of hotReplies.values()) if (ranked.items.some(item => item._id === row._id)) {
    ranked.items = hottestComments(ranked.items.map(item => item._id === row._id ? row : item));
  }
  for (const history of [ownHistory, ...publicHistories.values(), ...campusHistories.values()].filter(Boolean)) {
    history.value.items = history.value.items.map(item => {
      if (row.folded && [...(item.reply.ancestorIds || []), item.reply.rootId].includes(row._id)) return { ...item,
        reply: { ...item.reply, folded: true, hiddenByAncestor: true, content: '', images: [] }, context: { folded: true, content: '', imageCount: 0 } };
      if (item._id === row._id && !item.reply.hiddenByAncestor) return { ...item, reply: row };
      if (item.context._id === row._id) return { ...item, context: { ...item.context, folded: row.folded,
        content: row.folded ? '' : Array.from(row.content || '').slice(0, 100).join(''), imageCount: row.folded ? 0 : (row.images || []).length } };
      return item;
    });
    if (changed) history.time = 0;
  }
  if (notify) historyChanged();
  if (notify) for (const listener of commentListeners) {
    try { listener(row); } catch (error) { /* 展示订阅不能影响后台保存。 */ }
  }
}
function pendingComment(row) { const write = commentWrites.get(row._id); return write ? projectComment(row, write.desired) : row; }
function previewPost(post) {
  const content = post.fullContent || post.content;
  const points = Array.from(content);
  return { ...post, content: points.slice(0, 280).join(''), fullContent: content, truncated: points.length > 280 };
}
function updatePostList(value, id, getPreview, insert = false) {
  if (value.items.some(item => item._id === id)) {
    value.items = value.items.map(item => item._id === id ? getPreview() : item);
    return false;
  }
  if (insert) value.items = [getPreview(), ...value.items];
  return insert;
}
function likedPost(post, liked) {
  if (!post) return null;
  const delta = Boolean(post.liked) === liked ? 0 : liked ? 1 : -1;
  return { ...post, liked, likeCount: Math.max(0, (Number(post.likeCount) || 0) + delta) };
}
function bookmarkedPost(post, bookmarked) {
  if (!post) return null;
  const delta = Boolean(post.bookmarked) === bookmarked ? 0 : bookmarked ? 1 : -1;
  return { ...post, bookmarked, bookmarkCount: Math.max(0, (Number(post.bookmarkCount) || 0) + delta) };
}
function fresherPoll(currentPoll, incomingPoll) {
  if (!incomingPoll) return currentPoll || null;
  if (!currentPoll) return incomingPoll;
  const curHasCounts = Array.isArray(currentPoll.counts);
  const incHasCounts = Array.isArray(incomingPoll.counts);
  if (currentPoll.viewerChoice >= 0 && !(incomingPoll.viewerChoice >= 0)) return currentPoll;
  if (incomingPoll.viewerChoice >= 0 && !(currentPoll.viewerChoice >= 0)) return incomingPoll;
  if (currentPoll.ended && curHasCounts && (!incomingPoll.ended || !incHasCounts)) return currentPoll;
  if (incomingPoll.ended && incHasCounts && (!currentPoll.ended || !curHasCounts)) return incomingPoll;
  if ((currentPoll.version || 0) > (incomingPoll.version || 0) && (curHasCounts || !incHasCounts)) return currentPoll;
  return incomingPoll;
}

function latestQuoteBusiness(quote) {
  if (!quote || quote.unavailable || quote.collapsed) return quote;
  const savedPost = posts.get(quote._id);
  const business = quote.scope === 'campus' && savedPost?.campusBusiness && savedPost.campusBusiness.version > (quote.campusBusiness?.version ?? -1)
    ? savedPost.campusBusiness : quote.campusBusiness;
  const poll = quote.scope !== 'campus' && (savedPost?.poll || quote.poll)
    ? fresherPoll(savedPost?.poll, quote.poll) : quote.poll;
  const child = latestQuoteBusiness(quote.quote);
  return business === quote.campusBusiness && poll === quote.poll && child === quote.quote ? quote :
    { ...quote, ...(business ? { campusBusiness: business } : {}), ...(poll ? { poll } : {}), ...(child ? { quote: child } : {}) };
}

function pendingReactions(post) {
  const write = likeWrites.get(post._id);
  let value = write ? likedPost(post, write.desired) : post;
  const bookmark = bookmarkWrites.get(post._id);
  if (bookmark) value = bookmarkedPost(value, bookmark.desired);
  const current = posts.get(post._id);
  if (current && (current.quoteVersion || 0) > (value.quoteVersion || 0)) value = { ...value, quoteCount: current.quoteCount, quoteVersion: current.quoteVersion, quoted: current.quoted };
  if (value.scope === 'campus' && current?.campusBusiness && current.campusBusiness.version > (value.campusBusiness?.version ?? -1)) {
    value = { ...value, campusBusiness: current.campusBusiness };
  }
  if (value.scope !== 'campus' && (value.poll || current?.poll)) {
    const poll = fresherPoll(current?.poll, value.poll);
    if (poll && poll !== value.poll) value = { ...value, poll };
  }
  const quote = latestQuoteBusiness(value.quote);
  if (quote !== value.quote) value = { ...value, quote };
  return visiblePostSources(value);
}
function subscribePost(listener) { postListeners.add(listener); return () => postListeners.delete(listener); }
function cacheCompletePost(post) {
  posts.set(post._id, { ...post, content: post.fullContent || post.content, truncated: false });
  postTimes.set(post._id, Date.now());
}

function updatePost(post, prepend = false) {
  if (deleted.has(post._id)) return;
  post = pendingReactions(post);
  if (post.scope === 'campus') {
    rememberCampus(post);
    cacheCompletePost(post);
    for (const [category, entry] of campusFeeds) {
      const insert = prepend && (!category || post.campusSection === category);
      if (insert) entry.time = 0;
      updatePostList(entry.value, post._id, () => previewPost(post), insert);
    }
    for (const [key, cached] of publicContent) {
      if (!key.startsWith('campus:')) continue;
      if (key.endsWith(':album')) { if (prepend || post.editedAt) cached.time = 0; continue; }
      const ownKey = 'campus::';
      const insert = prepend && key.startsWith(ownKey) && post.isOwn && ownMatches(post, key.slice(ownKey.length));
      if (updatePostList(cached.value, post._id, () => previewPost(post), insert)) cached.value.nextOffset++;
      if (insert) cached.time = 0;
    }
    for (const cached of searchFeeds.values()) if (cached.value.kind === 'campus') {
      updatePostList(cached.value, post._id, () => previewPost(post));
      if (prepend || post.editedAt) cached.time = 0;
    }
    for (const listener of postListeners) {
      try { listener(post); } catch (_) { /* 页面监听不影响保存。 */ }
    }
    return;
  }
  if (post.contentType === 'news') {
    const previous = posts.get(post._id);
    if (previous) {
      const keepBody = !previous.bodyMissing && (post.bodyMissing || (!post.detailReady && post.bodyMissing === undefined));
      const images = [...new Set(post.detailReady ? [...(post.images || []), ...(previous.images || [])] :
        [...(previous.images || []), ...(post.images || [])])];
      const { sourceUrl, authors } = previous;
      post = { ...post, images,
        ...(previous.detailReady && !post.detailReady ? { sourceUrl, authors, detailReady: true } : {}),
        ...(keepBody ? { title: previous.title, content: previous.content, bodyMissing: previous.bodyMissing, translationVersion: previous.translationVersion } : {}) };
    }
    posts.set(post._id, post);
    postTimes.set(post._id, Date.now());
    for (const listener of postListeners) {
      try { listener(post); } catch (_) { /* 保存结果不受页面监听影响。 */ }
    }
    return;
  }
  const firstPublication = prepend && !posts.has(post._id);
  let preview;
  const getPreview = () => preview || (preview = previewPost(post));
  for (const cached of searchFeeds.values()) {
    if (prepend) cached.time = 0;
    if (cached.value.kind === 'square') updatePostList(cached.value, post._id, getPreview);
  }
  posts.set(post._id, post);
  postTimes.set(post._id, Date.now());
  if (followingFeed) updatePostList(followingFeed.value, post._id, getPreview);
  if (feed) updatePostList(feed.value, post._id, getPreview, prepend);
  else if (prepend) feed = { time: 0, value: { items: [getPreview()], hasMore: true, nextOffset: 0 } };
  for (const postType of ['all', 'posts', 'quotes', 'reposts']) {
    const cached = ownCache(postType), matches = ownMatches(post, postType);
    if (cached) {
      if (updatePostList(cached.value, post._id, getPreview, prepend && matches)) {
        cached.value.nextOffset += 1;
        if (Number.isSafeInteger(cached.value.total)) cached.value.total += 1;
      }
      if (firstPublication && Number.isSafeInteger(cached.value.allTotal)) cached.value.allTotal += 1;
    } else if (prepend && matches) {
      const saved = { time: 0, value: { items: [getPreview()], hasMore: true, nextOffset: 0 } };
      if (postType === 'all') ownFeed = saved; else profileFeeds.set(postType, saved);
    }
  }
  for (const [key, cached] of publicContent) {
    if (!key.endsWith(':album')) updatePostList(cached.value, post._id, getPreview);
  }
  for (const listener of postListeners) {
    try { listener(post); } catch (error) { /* 页面观察者不能影响已完成的保存或缓存更新。 */ }
  }
}
function unavailable(id) {
  if (deleted.has(id)) throw Object.assign(new Error('动态不存在或已不可见'), { code: 'POST_NOT_FOUND' });
  if (blockedAccounts.has(posts.get(id)?.author?.accountId)) throw Object.assign(new Error('对方已被你拉黑'), { code: 'USER_BLOCKED' });
}
function removedQuote(quote) {
  if (!quote) return quote;
  if (deleted.has(quote._id) || deleted.has(quote.repostPostId) || blockedAccounts.has(quote.author?.accountId) || blockedAccounts.has(quote.repostAuthorAccountId)) return quote.unavailable ? quote : { _id: quote._id, unavailable: true };
  const nested = removedQuote(quote.quote);
  return nested === quote.quote ? quote : { ...quote, quote: nested };
}
function removePost(id, knownOwn = false) {
  if (campusPostIds.has(id)) {
    campusFeedRevision++;
    deleted.add(id);
    revisions.set(id, ++mutation);
    posts.delete(id); postTimes.delete(id); replies.delete(id); hotReplies.delete(id);
    for (const key of children.keys()) if (key.startsWith(id + ':')) children.delete(key);
    for (const entry of campusFeeds.values()) entry.value.items = entry.value.items.filter(row => row._id !== id);
    for (const [key, entry] of publicContent) if (key.startsWith('campus:')) {
      const before = entry.value.items.length;
      entry.value.items = entry.value.items.filter(row => row._id !== id && row.postId !== id);
      if (before !== entry.value.items.length) entry.value.nextOffset = Math.max(0, entry.value.nextOffset - 1);
      if (entry.value.pinnedPostId === id) entry.value.pinnedPostId = '';
      entry.time = 0;
    }
    videosRevision++;
    for (const entry of searchFeeds.values()) if (entry.value.kind === 'campus') { entry.value.items = entry.value.items.filter(row => row._id !== id); entry.time = 0; }
    if (campusPin?.pinnedPostId === id) campusPin = { pinnedPostId: '', pinVersion: campusPin.pinVersion + 1 };
    for (const entry of campusHistories.values()) entry.value.items = entry.value.items.filter(row => row.postId !== id);
    for (const [key, entry] of profileVideos) if (key.startsWith('campus:')) { entry.value.items = entry.value.items.filter(row => row.postId !== id); entry.time = 0; }
    invalidateCampusStats();
    historyChanged(true);
    for (const post of posts.values()) if (post.scope === 'campus') {
      const next = visiblePostSources(post);
      if (next !== post) updatePost(next);
    }
    return;
  }
  for (const cached of searchFeeds.values()) if (cached.value.kind === 'square') { cached.value.items = cached.value.items.filter(row => row._id !== id); cached.time = 0; }
  if (followingFeed) { followingFeed.value.items = followingFeed.value.items.filter(row => row._id !== id); followingFeed.time = 0; }
  if (profilePin && profilePin.pinnedPostId === id) { pinRevision++; saveProfilePin({ pinnedPostId: '', pinVersion: profilePin.pinVersion + 1 }); }
  for (const history of [ownHistory, ...publicHistories.values(), ...campusHistories.values()].filter(Boolean)) history.value.items = history.value.items.filter(item => item.postId !== id);
  for (const [key, cached] of publicContent) { const oldLength = cached.value.items.length; cached.value.items = cached.value.items.filter(row => key.endsWith(':album') ? row.postId !== id : row._id !== id); if (!key.endsWith(':album') && cached.value.items.length !== oldLength) cached.value.nextOffset = Math.max(0, cached.value.nextOffset - 1); if (cached.value.pinnedPostId === id) cached.value.pinnedPostId = ''; cached.time = 0; }
  historyChanged(true);
  invalidateOwnStats();
  const newlyRemoved = !deleted.has(id);
  const row = posts.get(id) || (ownFeed && ownFeed.value.items.find(item => item._id === id));
  const own = knownOwn || Boolean(row && (row.isOwn || row.author && users.getCachedUser() && users.getCachedUser().accountId && row.author.accountId === users.getCachedUser().accountId));
  if (!deleted.has(id)) removals += 1;
  deleted.add(id);
  if (albumFeed) {
    if (albumFeed.value.items.some(item => item.postId === id)) albumFeed.value.nextOffset = Math.max(0, albumFeed.value.nextOffset - 1);
    albumFeed.value.items = albumFeed.value.items.filter(item => item.postId !== id);
    albumFeed.time = 0;
  }
  for (const cached of profileVideos.values()) {
    cached.value.items = cached.value.items.filter(item => item.postId !== id);
    cached.time = 0;
  }
  revisions.set(id, ++mutation);
  posts.delete(id); postTimes.delete(id); replies.delete(id); hotReplies.delete(id);
  if (newlyRemoved && own && ownFeed && Number.isSafeInteger(ownFeed.value.total)) ownFeed.value.total = Math.max(0, ownFeed.value.total - 1);
  for (const key of children.keys()) if (key.startsWith(`${id}:`)) children.delete(key);
  for (const [postType, cached] of [['feed', feed], ['all', ownFeed], ...profileFeeds]) if (cached) {
    const removed = cached.value.items.some(post => post._id === id);
    if (newlyRemoved && own && postType !== 'feed' && postType !== 'all' && row && Number.isSafeInteger(cached.value.total) && ownMatches(row, postType)) cached.value.total = Math.max(0, cached.value.total - 1);
    if (newlyRemoved && own && Number.isSafeInteger(cached.value.allTotal)) cached.value.allTotal = Math.max(0, cached.value.allTotal - 1);
    cached.value.items = cached.value.items.filter(post => post._id !== id);
    if (removed) cached.value.nextOffset = Math.max(0, cached.value.nextOffset - 1);
    cached.time = 0;
  }
  for (const post of [...posts.values()]) {
    const visible = visiblePostSources(post);
    if (visible !== post) updatePost(visible);
  }
}
function publishConnectionError(error, preparing) {
  const detail = String(error?.errMsg || error?.message || '');
  const rawCode = error?.errCode ?? detail.match(/\berrCode:\s*(-\d+)/i)?.[1];
  const match = String(rawCode ?? '').match(/^-\d{4,8}$/);
  const code = match ? match[0] : '';
  const suffix = code ? `（${code}）` : '';
  let message = preparing ? '视频处理结果尚未返回，附件已保留，可重试' : '未能确认视频是否发布，正文和附件已保留，请重试';
  if (/timed?\s*out|timeout|超时/i.test(detail)) message = '视频处理或云函数等待超时，正文和附件已保留，请重试';
  else if (/out of memory|memory limit|heap limit|内存/i.test(detail)) message = '云函数内存不足，请调高 userService 的运行内存后重试';
  else if (/cannot find module|module_not_found|require stack|function not exist|invalid env/i.test(detail)) message = '发布云函数未就绪，请检查 userService 的部署及依赖';
  return Object.assign(new Error(`${message}${suffix}`), { code: preparing ? 'VIDEO_PREPARATION_UNCONFIRMED' : 'VIDEO_PUBLICATION_UNCONFIRMED' });
}
let writing = 0;
function displayOwner() { return users.getCachedUser()?._id || 'guest'; }
function snapshot(key) { return display.read(displayOwner(), 'square', key); }
function savedEntry(key) {
  const value = snapshot(key);
  return value ? { time: 0, value } : null;
}
function restoreEntry(map, key, diskKey) {
  if (!map.has(key)) {
    const entry = savedEntry(diskKey);
    if (entry) map.set(key, entry);
  }
  return map.get(key);
}
function readDisplay(diskKey, mergeKey, request) {
  const revision = display.revision(), account = displayOwner();
  return merged(mergeKey, async () => {
    const value = await request();
    if (diskKey && value && !writing && revision === display.revision() && account === displayOwner() &&
        !likeWrites.size && !bookmarkWrites.size && !commentWrites.size && !followWrites.size) {
      const save = diskKey === 'stats' || (diskKey === 'feed' && value.items.length > 20) ? display.writeLater : display.write;
      save(account, 'square', diskKey, value, 6 * 3600000);
    }
    return value;
  });
}
function confirmReaction(data, post) {
  const account = displayOwner(), like = data.kind === 'like';
  const fields = like ? ['likeCount', 'liked'] : ['bookmarkCount', 'bookmarked', 'bookmarkSortKey'];
  display.invalidateKeys('square', key => like ? key === 'stats' || key === 'liked' :
    key === 'folders' || key.startsWith('bookmarked:'));
  display.reconcile('square', data.postId, (entry, value) => {
    let changed = false;
    function update(row) {
      if (!row || typeof row !== 'object') return;
      if (row._id === data.postId) {
        for (const field of fields) {
          if (field !== fields[0] && entry.owner !== account) continue;
          if (post[field] !== undefined && row[field] !== post[field]) { row[field] = post[field]; changed = true; }
        }
      }
      for (const child of Object.values(row)) if (child && typeof child === 'object') update(child);
    }
    update(value);
    return changed;
  });
}
function invalidateMutation(action, data) {
  if (action.includes('CampusBookmarkFolder')) return;
  if (action.includes('BookmarkFolder')) {
    display.invalidateKeys('square', key => key === 'folders' || key.startsWith('bookmarked:'));
  } else if (action === 'setSquareFollow') {
    display.invalidateKeys('square', key => key === 'following' || key.startsWith('relation:') || key.startsWith('search:'));
  } else if (action === 'setSquareProfilePin') {
    display.invalidateKeys('square', key => key.startsWith('own:') || key.startsWith('public:'));
  } else if (action === 'setSquareCommentState') {
    display.invalidateKeys('square', key => key === 'comments:' + data.postId ||
      key.startsWith('comments:' + data.postId + ':') || key.startsWith('history:'));
  } else {
    display.clear(undefined, 'square');
  }
}
function saveConfirmedFeed(post) {
  if (post?.scope === 'campus') return;
  if (writing || likeWrites.size || bookmarkWrites.size || commentWrites.size || followWrites.size) return;
  const account = displayOwner();
  if (feed) display.write(account, 'square', 'feed', feed.value, 6 * 3600000);
  if (post) display.write(account, 'square', 'post:' + post._id, post, 6 * 3600000);
}
async function call(action, data = {}, authenticated = false) {
  session();
  const id = data.postId || data.post?.postId;
  const campusTarget = data.campus === true || action !== 'getSquarePost' && id && campusPostIds.has(id);
  const campus = Boolean(campusTarget || data.scope === 'campus' || action.includes('Campus'));
  if (campusTarget) data = { ...data, campus: true, schoolId: campusBookmarkSchool() };
  const mutation = !campus && /^(set|publish|edit|delete|create|rename|process)/.test(action);
  if (mutation) { writing++; display.fence(); }
  try {
    const result = await requestSquare(action, data, authenticated);
    if (mutation) {
      if (action === 'setSquareReaction' && result?.post) confirmReaction(data, result.post);
      else invalidateMutation(action, data);
    }
    return result;
  } catch (error) {
    if (!campus && /NOT_FOUND|FORBIDDEN|BLOCKED|UNAVAILABLE_POST/.test(error.code || '')) display.clear(undefined, 'square');
    throw error;
  } finally {
    if (mutation) { writing--; display.fence(); }
  }
}
async function requestSquare(action, data, authenticated) {
  session();
  if (authenticated && !users.getCachedUser()) throw Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' });
  const version = generation;
  const auth = users.cloudSession?.();
  let response;
  try { response = await wx.cloud.callFunction({ name: users.USER_SERVICE_FUNCTION, data: { action, ...data,
    ...(!authenticated ? { personalize: Boolean(users.getCachedUser()) } : {}), ...auth } }); }
  catch (error) {
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    if (action === 'prepareSquareVideo' || ['publishSquarePost', 'publishCampusPost'].includes(action) && data.post?.media?.some(item => item.type === 'video')) throw publishConnectionError(error, action === 'prepareSquareVideo');
    throw new Error(action === 'listSquareBlockedUsers' ? '黑名单暂时无法读取，请稍后重试' : action === 'translateNews' ? '小萃翻译暂时无法连接，请稍后重试' :
      action === 'listNewsPosts' ? '暂时无法连接全球新闻，请稍后重试' : '暂时无法连接广场，请稍后重试');
  }
  session();
  if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
  const result = response.result;
  if (!result || !result.success) {
    if (result && (!auth?.sessionToken || auth.sessionToken === users.cloudSession?.()?.sessionToken)) users.rejectSession?.(result.code);
    throw Object.assign(new Error(result && result.code !== 'INVALID_ACTION' ? result.message :
      action === 'listNewsPosts' ? '全球新闻服务尚未部署，请联系管理员' :
        ['processSquareAIReply', 'optimizeSquareContent', 'translateNews'].includes(action) ? 'AI 服务需要更新，请重新部署整个 userService' : action === 'listSquareAlbum' ? '相册服务需要更新，请重新部署 userService 云函数' :
        action === 'listSquareVideos' ? '视频服务需要更新，请重新部署 userService 云函数' :
        action === 'listSquareLikedPosts' ? '喜欢列表服务尚未更新' :
        action === 'listSquareBookmarkedPosts' ? '书签列表服务尚未更新，请联系管理员' :
        action.includes('Campus') ? '校园圈服务尚未更新，请联系管理员' :
        action === 'editSquarePost' ? '编辑动态服务尚未更新' :
        action === 'reportSquareUser' ? '用户举报服务需要更新，请重新部署 userService 云函数' :
        action === 'setSquareBlock' ? '拉黑服务需要更新，请重新部署 userService 云函数' :
        action === 'listSquareBlockedUsers' ? '黑名单服务尚未更新，请联系管理员' :
        ['listSquareReplyChildren', 'setSquareCommentState', 'listSquareOwnReplies', 'getSquareReplyContext'].includes(action) ? '评论服务需要更新，请重新部署 userService 云函数' : '动态广场暂时无法连接，请稍后重试'), { code: result && result.code });
  }
  if (!result.square) throw new Error('动态读取失败，请重试');
  return data.campus || data.scope === 'campus' || action.includes('Campus') ? stableCampusMedia(result.square) : result.square;
}
function merged(key, request) {
  if (pending.has(key)) return pending.get(key);
  const promise = request().finally(() => { if (pending.get(key) === promise) pending.delete(key); });
  pending.set(key, promise);
  return promise;
}
function cachedNewsTranslation(id, version) {
  session();
  return newsTranslations.get(`${id}:${version}`) || null;
}
function translateNews(id, version) {
  const cached = cachedNewsTranslation(id, version);
  if (cached) return Promise.resolve(cached);
  const current = generation;
  const key = `${id}:${version}`;
  return merged(`translation:${key}`, async () => {
    try {
      const { translation } = await call('translateNews', { postId: id, version }, true);
      if (translation?.version !== version || typeof translation.title !== 'string' || !translation.title.trim() ||
          typeof translation.content !== 'string') throw new Error('小萃未能返回完整译文，请重试');
      newsTranslations.set(key, translation);
      if (newsTranslations.size > 32) newsTranslations.delete(newsTranslations.keys().next().value);
      return translation;
    } finally {
      session();
      if (generation === current && users.invalidateAIUsage) users.invalidateAIUsage();
    }
  });
}
function isNewsFresh(language) {
  session();
  const entry = newsFeeds.get(language);
  return Boolean(entry?.time && Date.now() - entry.time < TTL);
}
function cachedNews(language = 'en') {
  session();
  const value = restoreEntry(newsFeeds, language, 'news:' + language)?.value;
  if (!value) return null;
  return { ...value, items: value.items.filter(item => !deleted.has(item._id)).map(item => {
    const current = posts.get(item._id);
    if (!current) return item;
    const { title, content, images, bodyMissing, translationVersion, liked, bookmarked, likeCount, replyCount } = current;
    return { ...item, title, content, images, bodyMissing, translationVersion, liked, bookmarked, likeCount, replyCount };
  }) };
}
function listNews({ language = 'en', offset = 0, anchor = 0, force = false } = {}) {
  session();
  const cached = newsFeeds.get(language);
  if (!force && !offset && cached && Date.now() - cached.time < TTL) return Promise.resolve(cachedNews(language));
  return readDisplay('news:' + language, `news:${language}:${offset ? anchor : 0}:${offset}`, async () => {
    const before = new Map(revisions);
    const result = await call('listNewsPosts', { language, offset, anchor });
    const previous = newsFeeds.get(language)?.value;
    if (offset && (previous?.anchor !== anchor || previous.nextOffset !== offset)) return cachedNews(language);
    const ids = new Set(), urls = new Set(), items = [], received = new Set(result.items);
    // 有效期内下拉可能返回同一个首屏快照，保留已加载的后续页。
    const sameSnapshot = !offset && previous?.anchor === result.anchor;
    const rows = offset ? [...previous.items, ...result.items] : sameSnapshot ? [...result.items, ...previous.items] : result.items;
    for (const row of rows) {
      if (deleted.has(row._id) || ids.has(row._id) || urls.has(row.newsUrlKey)) continue;
      ids.add(row._id); urls.add(row.newsUrlKey); items.push(row);
      if (received.has(row) && before.get(row._id) === revisions.get(row._id)) updatePost(row);
    }
    const pagination = sameSnapshot ? { nextOffset: previous.nextOffset, hasMore: previous.hasMore } : {};
    newsFeeds.set(language, { time: offset ? newsFeeds.get(language).time : Date.now(), value: { ...result, ...pagination, items } });
    return cachedNews(language);
  });
}
// 后台只取得第一页，不能把它当作整条时间线。用新旧页共同的最后一行对齐后续分页。
function resumeFeed(latest, saved, reading) {
  const previous = latest.value, head = saved.value;
  if (!head.hasMore || !previous.items.length) return;
  const index = new Map(previous.items.map((row, i) => [row._id, i]));
  const boundary = head.items.slice().reverse().find(row => index.has(row._id));
  if (!boundary) {
    // 完全没有交集时不猜测位移。浏览中保留原窗口，下次显式刷新从最新一页重新开始。
    if (reading) {
      saved.value = previous;
      saved.skipped = latest.skipped;
    }
    return;
  }
  const end = index.get(boundary._id) + 1;
  const tail = previous.items.slice(end);
  const rows = reading ? head.items.filter(row => index.has(row._id)) : head.items;
  if (typeof head.nextCursor === 'string') {
    saved.value = { ...head, items: [...rows, ...tail],
      ...(tail.length ? { hasMore: previous.hasMore, nextCursor: previous.nextCursor } : {}) };
    return;
  }
  // 上一次已暂缓展示的头部不能在本次再计入分页偏移。
  saved.skipped = head.nextOffset - rows.length;
  saved.value = { ...head, items: [...rows, ...tail],
    nextOffset: Math.max(head.nextOffset, previous.nextOffset + head.nextOffset - end - (latest.skipped || 0)),
    hasMore: tail.length ? previous.hasMore : head.hasMore };
}
function list({ force = false, offset = 0, mine = false, postType = 'all', reading = false } = {}) {
  session();
  const blockVersion = blockRevision;
  const cached = mine ? ownCache(postType) : feed;
  if (!force && !offset && cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.value);
  return readDisplay(mine ? 'own:' + postType : 'feed', `${mine ? 'own:' + postType : 'feed'}:${offset}:${blockVersion}`, async () => {
    const pinBefore = pinRevision;
    const revision = mutation;
    const before = new Map(revisions);
    let requestOffset = offset, removalVersion = removals;
    let result = await call('listSquarePosts', { offset: requestOffset, ...(mine ? { mine: true, ...(postType !== 'all' ? { postType } : {}) } : {}) }, mine);
    // 删除会移动服务端分页位置，旧分页返回时重新对齐首页，防止跳过一条动态。
    if (removalVersion !== removals) {
      requestOffset = 0; removalVersion = removals;
      result = await call('listSquarePosts', { offset: 0, ...(mine ? { mine: true, ...(postType !== 'all' ? { postType } : {}) } : {}) }, mine);
      if (removalVersion !== removals) throw new Error('动态列表已更新，请刷新后重试');
    }
    if (mine && (result.mine !== true || postType !== 'all' && result.postType !== postType)) throw new Error('个人动态服务需要更新，请重新部署 userService 云函数');
    if (!mine && blockVersion !== blockRevision) throw Object.assign(new Error('拉黑关系已更新，请刷新'), { code: 'BLOCK_CHANGED' });
    if (mine && postType === 'posts') {
      if (pinBefore !== pinRevision || profilePin && Number.isSafeInteger(result.pinVersion) && result.pinVersion < profilePin.pinVersion) throw Object.assign(new Error('置顶状态已更新，请重试'), { code: 'PIN_CHANGED' });
      if (typeof result.pinnedPostId === 'string') saveProfilePin(result);
    }
    const currentItems = visiblePosts(result.items.filter(post => !deleted.has(post._id)).map(post => pendingReactions(before.get(post._id) !== revisions.get(post._id) && posts.has(post._id) ? previewPost(posts.get(post._id)) : post)));
    const timestamp = post => new Date(post.createdAt && post.createdAt.$date || post.createdAt).getTime() || 0;
    const latest = mine ? ownCache(postType) : feed;
    const items = (requestOffset || revision !== mutation) && latest ? [...new Map([...latest.value.items, ...currentItems].map(item => [item._id, item])).values()].sort((a, b) => timestamp(b) - timestamp(a)) : currentItems;
    const total = mine && latest && (requestOffset || revision !== mutation) && Number.isSafeInteger(latest.value.total) ? latest.value.total : result.total;
    const allTotal = mine && latest && (requestOffset || revision !== mutation) ? latest.value.allTotal : result.allTotal;
    const saved = { value: { ...result, ...(mine && Number.isSafeInteger(total) ? { total } : {}), ...(Number.isSafeInteger(allTotal) ? { allTotal } : {}), items }, time: Date.now() };
    if (!mine && !force && !offset && revision === mutation && latest?.time &&
        (reading || latest.value.nextOffset > result.nextOffset)) {
      resumeFeed(latest, saved, reading);
    }
    if (!mine && requestOffset && latest) saved.skipped = latest.skipped;
    if (mine && postType === 'all') ownFeed = saved;
    else if (mine) {
      if (postType === 'posts' && profilePin) Object.assign(saved.value, profilePin, { items: orderProfileItems(items, profilePin.pinnedPostId) });
      profileFeeds.set(postType, saved);
    }
    else feed = saved;
    for (const post of currentItems) if (!post.truncated || typeof post.fullContent === 'string') {
      cacheCompletePost(post);
    }
    return saved.value;
  });
}
function listLikedPosts({ cursor = '', schoolId = '' } = {}) {
  if (schoolId) return requestCampusRows('listCampusLikedPosts', { cursor }, schoolId);
  session();
  const blockVersion = blockRevision;
  return readDisplay(cursor ? null : 'liked', `liked:${cursor}:${blockVersion}`, async () => {
    const before = new Map(revisions);
    const result = await call('listSquareLikedPosts', { cursor }, true);
    if (blockVersion !== blockRevision) throw Object.assign(new Error('拉黑关系已更新，请刷新'), { code: 'BLOCK_CHANGED' });
    const items = visiblePosts(result.items.filter(post => !deleted.has(post._id)).map(post => {
      const local = posts.get(post._id);
      const current = pendingReactions(local && before.get(post._id) !== revisions.get(post._id) ? { ...previewPost(local), likedAt: post.likedAt } : post);
      if (before.get(post._id) === revisions.get(post._id) && !likeWrites.has(post._id) && !bookmarkWrites.has(post._id)) {
        cacheCompletePost(current);
      }
      return current;
    })).filter(post => post.liked);
    return { ...result, items };
  });
}
function cachedHistoryPosts(kind, folderId = '') {
  session();
  if (!users.getCachedUser()) return [];
  const value = snapshot(kind === 'liked' ? 'liked' : 'bookmarked:' + folderId);
  return visiblePosts(value?.items || []);
}
function cachedBookmarkedPosts() {
  session();
  if (!users.getCachedUser()) return [];
  return visiblePosts([...posts.values()].filter(post => post.bookmarkSortKey &&
    (bookmarkWrites.get(post._id)?.confirmed?.bookmarked ?? post.bookmarked)))
    .sort((a, b) => b.bookmarkSortKey.localeCompare(a.bookmarkSortKey));
}
function listBookmarkedPosts({ cursor = '', folderId = '', schoolId = '' } = {}) {
  if (schoolId) return requestCampusRows('listCampusBookmarkedPosts', { cursor, folderId }, schoolId);
  session();
  const blockVersion = blockRevision;
  return readDisplay(cursor ? null : 'bookmarked:' + folderId, `bookmarked:${folderId}:${cursor}:${blockVersion}`, async () => {
    const before = new Map(revisions);
    const result = await call('listSquareBookmarkedPosts', { cursor, ...(folderId ? { folderId } : {}) }, true);
    if (blockVersion !== blockRevision) throw Object.assign(new Error('拉黑关系已更新，请刷新'), { code: 'BLOCK_CHANGED' });
    const items = visiblePosts(result.items.map(post => {
      const id = post._id, local = posts.get(id);
      const changed = before.get(id) !== revisions.get(id);
      if (changed && local) return pendingReactions(previewPost(local));
      const current = pendingReactions(post);
      if (!likeWrites.has(id) && !bookmarkWrites.has(id) && !deleted.has(id)) {
        cacheCompletePost(current);
      }
      return current;
    })).filter(post => post.bookmarked);
    return { ...result, items };
  });
}
function rememberCampus(post) {
  if (!post?._id) return;
  // 未带板块参数的查找失败只代表公开入口不可见。
  if (!campusPostIds.has(post._id)) deleted.delete(post._id);
  campusPostIds.add(post._id);
  if (post.quote) rememberCampus(post.quote);
  if (post.repostPostId) campusPostIds.add(post.repostPostId);
}
function isCampusPost(id) { session(); return campusPostIds.has(id); }
function stableCampusMedia(value) {
  const key = campusMediaPath(value);
  if (key) {
    const now = Date.now();
    const old = campusMedia.get(key);
    if (old && old.until > now) return old.url;
    if (campusMedia.size >= 512) campusMedia.delete(campusMedia.keys().next().value);
    campusMedia.set(key, { url: value, until: now + 90000 });
  } else if (Array.isArray(value)) return value.map(stableCampusMedia);
  else if (value && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stableCampusMedia(item)]));
  }
  return value;
}
async function renewCampusMedia(url) {
  const key = campusMediaPath(url);
  if (!key) return url;
  session();
  const schoolId = campusBookmarkSchool();
  if (!schoolId) throw Object.assign(new Error('校园圈仅对已认证学生开放'), { code: 'CAMPUS_SCHOOL_REQUIRED' });
  const known = campusMedia.get(key);
  if (known?.until > Date.now()) return known.url;
  return merged('campus-media:' + key, async () => {
    const result = await requestCampus('getCampusMedia', { path: key }, schoolId);
    if (campusMediaPath(result.url) !== key) throw new Error('媒体暂时无法查看，请稍后重试');
    return result.url;
  });
}
function isCampusFresh(category = '') {
  session();
  const entry = campusFeeds.get(category);
  return Boolean(entry && Date.now() - entry.time < TTL);
}
function cachedCampus(category = '') {
  session();
  const entry = campusFeeds.get(category);
  return entry ? { ...entry.value, items: visiblePosts(entry.value.items) } : null;
}
function listCampus({ category = '', cursor = '', force = false, reading = false } = {}) {
  session();
  const schoolId = campusBookmarkSchool();
  if (!schoolId) return Promise.reject(Object.assign(new Error('校园圈仅对已认证学生开放'), { code: 'CAMPUS_SCHOOL_REQUIRED' }));
  if (!force && !cursor && isCampusFresh(category)) return Promise.resolve(cachedCampus(category));
  const before = new Map(revisions), version = campusFeedRevision;
  return merged(['campus', category, cursor, version].join(':'), async () => {
    const result = await call('listCampusPosts', { schoolId, category, cursor }, true);
    if (version !== campusFeedRevision) return listCampus({ category, force: true });
    const page = result.items.map(post => {
      rememberCampus(post);
      const saved = posts.get(post._id);
      return pendingReactions(saved && before.get(post._id) !== revisions.get(post._id) ? saved : post);
    }).filter(post => !deleted.has(post._id));
    for (const post of page) cacheCompletePost(post);
    const cached = campusFeeds.get(category);
    const previous = cursor ? cached?.value.items || [] : [];
    const items = [...new Map([...previous, ...page.map(previewPost)].map(post => [post._id, post])).values()];
    const saved = { time: Date.now(), value: { ...result, items } };
    if (!force && !cursor && cached?.time) resumeFeed(cached, saved, reading);
    campusFeeds.set(category, saved);
    return cachedCampus(category);
  });
}
function consumeCampusPublication() { session(); const value = campusPublication; campusPublication = null; return value; }

function campusBookmarkSchool() {
  const user = users.getCachedUser();
  return campusSchool(user);
}
async function requestCampus(action, payload, schoolId) {
  const currentSchool = () => {
    if (campusBookmarkSchool() !== schoolId) throw Object.assign(
      new Error('学校认证已变更，请重新进入校园圈'), { code: 'CAMPUS_SCHOOL_CHANGED' });
  };
  currentSchool();
  const result = await call(action, { ...payload, schoolId }, true);
  currentSchool();
  return result;
}
async function requestCampusRows(action, params, schoolId) {
  session();
  const before = new Map(revisions);
  const result = await requestCampus(action, params, schoolId);
  const items = visiblePosts(result.items.map(post => {
    rememberCampus(post);
    const local = posts.get(post._id), changed = before.get(post._id) !== revisions.get(post._id);
    const row = pendingReactions(changed && local ? { ...post, ...local } : post);
    if (!deleted.has(row._id)) cacheCompletePost(row);
    return row;
  }));
  return { ...result, items };
}
function cachedBookmarkFolders(schoolId = '') {
  if (schoolId) {
    session();
    return campusBookmarkSchool() === schoolId ? campusFolderCache.get(schoolId)?.value || null : null;
  }
  session(); bookmarkFoldersCache ||= savedEntry('folders');
  return users.getCachedUser() && bookmarkFoldersCache ? bookmarkFoldersCache.value : null;
}
function invalidateBookmarkFolders() {
  bookmarkFoldersRevision++;
  if (bookmarkFoldersCache) bookmarkFoldersCache.time = 0;
}
function listBookmarkFolders({ force = false, schoolId = '' } = {}) {
  session();
  if (!users.getCachedUser()) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  if (schoolId) {
    const cached = campusBookmarkSchool() === schoolId && campusFolderCache.get(schoolId);
    if (!force && cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.value);
    const revision = campusFolderRevisions.get(schoolId) || 0;
    return merged(JSON.stringify(['campusFolders', schoolId, revision]), async () => {
      const result = await requestCampus('listCampusBookmarkFolders', {}, schoolId);
      if (revision !== (campusFolderRevisions.get(schoolId) || 0)) return listBookmarkFolders({ force: true, schoolId });
      if (!Array.isArray(result?.folders)) throw new Error('校园圈收藏夹加载失败');
      campusFolderCache.set(schoolId, { value: result, time: Date.now() });
      return result;
    });
  }
  if (!force && bookmarkFoldersCache && Date.now() - bookmarkFoldersCache.time < TTL) {
    return Promise.resolve(bookmarkFoldersCache.value);
  }
  const version = generation, revision = bookmarkFoldersRevision, blockVersion = blockRevision;
  return readDisplay('folders', `bookmarkFolders:${revision}:${blockVersion}`, async () => {
    const result = await call('listBookmarkFolders', {}, true);
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    if (revision !== bookmarkFoldersRevision) return listBookmarkFolders({ force: true });
    if (!result || !Array.isArray(result.folders)) throw new Error('收藏夹加载失败，请更新 userService 云函数');
    bookmarkFoldersCache = { value: result, time: Date.now() };
    return result;
  });
}
async function mutateBookmarkFolders(action, payload, schoolId) {
  session();
  if (!users.getCachedUser()) throw Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' });
  const version = generation;
  const result = schoolId
    ? await requestCampus(action.replace('BookmarkFolder', 'CampusBookmarkFolder'), payload, schoolId)
    : await call(action, payload, true);
  session();
  if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
  if (!result || !Array.isArray(result.folders)) throw new Error('收藏夹操作失败，请重试');
  const entry = { value: result, time: Date.now() };
  if (schoolId) {
    campusFolderRevisions.set(schoolId, (campusFolderRevisions.get(schoolId) || 0) + 1);
    campusFolderCache.set(schoolId, entry);
  } else {
    bookmarkFoldersRevision++;
    bookmarkFoldersCache = entry;
  }
  return result;
}
function createBookmarkFolder(name, schoolId) { return mutateBookmarkFolders('createBookmarkFolder', { name }, schoolId); }
function renameBookmarkFolder(folderId, name, schoolId) { return mutateBookmarkFolders('renameBookmarkFolder', { folderId, name }, schoolId); }
function setDefaultBookmarkFolder(folderId, schoolId) { return mutateBookmarkFolders('setDefaultBookmarkFolder', { folderId }, schoolId); }
function deleteBookmarkFolder(folderId, schoolId) { return mutateBookmarkFolders('deleteBookmarkFolder', { folderId }, schoolId); }
function searchKey(keyword, accountId, kind) { return JSON.stringify([String(keyword || '').trim(), accountId || '', kind || 'square']); }
function cachedSearch({ keyword = '', accountId = '', kind = 'square' } = {}) {
  session(); const key = searchKey(keyword, accountId, kind), cached = kind === 'campus' ? searchFeeds.get(key) : restoreEntry(searchFeeds, key, 'search:' + key);
  if (!cached) return null;
  if (kind !== 'users') cached.value.items = visiblePosts(cached.value.items.filter(row => !deleted.has(row._id)).map(row => posts.has(row._id) ? previewPost(posts.get(row._id)) : row));
  return cached.value;
}
function searchContent({ keyword = '', accountId = '', kind = 'square', cursor = '', force = false } = {}) {
  session(); keyword = String(keyword).trim(); const key = searchKey(keyword, accountId, kind), cached = searchFeeds.get(key);
  if (!force && !cursor && cached && Date.now() - cached.time < TTL) return Promise.resolve(cachedSearch({ keyword, accountId, kind }));
  const revision = removals, epoch = publicEpoch.get(accountId) || 0, before = new Map(revisions), blockVersion = blockRevision, campusVersion = campusFeedRevision;
  const campus = kind === 'campus';
  return readDisplay(campus ? '' : 'search:' + key, `search:${key}:${cursor}:${revision}:${epoch}:${blockVersion}`, async () => {
    let result;
    try { result = await call('searchSquareContent', { keyword, accountId, kind, cursor, ...(campus ? { scope: 'campus', schoolId: campusBookmarkSchool() } : {}) }, Boolean(accountId || kind !== 'square')); }
    catch (error) { if (accountId && error.code === 'PROFILE_NOT_FOUND') { clearPublicAccount(accountId); if (typeof users.invalidatePublicProfile === 'function') users.invalidatePublicProfile(accountId, { unavailable: true }); } throw error; }
    if (revision !== removals || campus && campusVersion !== campusFeedRevision || epoch !== (publicEpoch.get(accountId) || 0) || kind !== 'users' && blockVersion !== blockRevision) throw Object.assign(new Error('搜索内容已更新，请重试'), { code: 'SEARCH_CHANGED' });
    if (result.kind !== kind || result.keyword !== keyword || result.accountId !== accountId || !Array.isArray(result.items) || typeof result.hasMore !== 'boolean' || typeof result.nextCursor !== 'string' || result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error('搜索服务需要更新，请部署完整 userService');
    if (campus) for (const row of result.items) if (row.scope === 'campus') rememberCampus(row);
    const rows = kind !== 'users' ? visiblePosts(result.items.filter(row => (row.scope === 'campus') === campus && !deleted.has(row._id)).map(row => pendingReactions(before.get(row._id) !== revisions.get(row._id) && posts.has(row._id) ? previewPost(posts.get(row._id)) : row))) : result.items;
    const previous = searchFeeds.get(key), id = row => kind === 'users' ? row.accountId : row._id;
    const items = [...new Map([...(cursor && previous ? previous.value.items : []), ...rows].map(row => [id(row), row])).values()];
    searchFeeds.set(key, { value: { ...result, items }, time: Date.now() });
    if (searchFeeds.size > 32) searchFeeds.delete(searchFeeds.keys().next().value);
    if (kind !== 'users') for (const row of rows) cacheCompletePost(row);
    return cachedSearch({ keyword, accountId, kind });
  });
}

function cachedProfileReplies(accountId, scope = 'square') {
  session();
  if (unavailablePublicAccounts.has(accountId) || blockedAccounts.has(accountId)) return null;
  return (scope === 'campus' ? campusHistories.get(accountId) : restoreEntry(publicHistories, accountId, 'history:' + accountId))?.value || null;
}
function cachedPublicContent(accountId, kind, scope = 'square') {
  session();
  if (!users.getCachedUser() || unavailablePublicAccounts.has(accountId) || blockedAccounts.has(accountId)) return null;
  const campus = scope === 'campus';
  const key = campus ? 'campus:' + accountId + ':' + kind : accountId + ':' + kind;
  let cached = campus ? publicContent.get(key) : restoreEntry(publicContent, key, 'public:' + key);
  if (!cached && !campus && ['posts', 'quotes', 'reposts', 'album'].includes(kind)) {
    const known = [...posts.values()].filter(row => row.author && row.author.accountId === accountId && row.scope !== 'campus' && !deleted.has(row._id));
    const items = kind === 'album' ? known.filter(row => !row.repostPostId).flatMap(row => (row.images || []).map((fileID, index) => ({ _id: `${row._id}_${index}`, postId: row._id, fileID, createdAt: row.createdAt, index }))) :
      orderProfileItems(known.filter(row => ownMatches(row, kind)).map(previewPost), '');
    if (items.length) { cached = { time: 0, value: { profileAccountId: accountId, items, hasMore: true, nextOffset: 0 } }; publicContent.set(key, cached); }
  }
  if (!cached) return null;
  if (kind !== 'album') cached.value.items = orderProfileItems(visiblePosts(cached.value.items.map(row => posts.has(row._id) ? previewPost(posts.get(row._id)) : row)), kind === 'posts' ? cached.value.pinnedPostId : '');
  return cached.value;
}
function listPublicContent(accountId, kind, { force = false, offset = 0, scope = 'square' } = {}) {
  session();
  const campus = scope === 'campus', mine = campus && !accountId;
  const ownCampusAll = mine && kind === 'all';
  if ((!mine && !/^[1-9][0-9]{7}$/.test(accountId || '')) || (!ownCampusAll && !['posts', 'quotes', 'reposts', 'album'].includes(kind))) return Promise.reject(new Error('个人主页参数不正确'));
  const school = ownCampusAll && campusBookmarkSchool();
  if (ownCampusAll && !school) return Promise.reject(Object.assign(new Error('校园圈仅对已认证学生开放'), { code: 'CAMPUS_SCHOOL_REQUIRED' }));
  const key = campus ? 'campus:' + accountId + ':' + kind : accountId + ':' + kind, cached = publicContent.get(key);
  if (!force && !offset && cached && Date.now() - cached.time < TTL) return Promise.resolve(cachedPublicContent(accountId, kind, scope));
  return readDisplay(campus ? '' : 'public:' + key, `public:${key}:${offset}:${publicEpoch.get(accountId) || 0}`, async () => {
    const removalVersion = removals, before = new Map(revisions), epoch = publicEpoch.get(accountId) || 0, version = campusFeedRevision;
    let result;
    try { result = await call(kind === 'album' ? 'listSquareAlbum' : 'listSquarePosts', { ...(mine ? kind === 'album' ? {} : { mine: true } : { profileAccountId: accountId }), offset, ...(campus ? { scope, schoolId: campusBookmarkSchool() } : {}),
      ...(kind !== 'album' ? { postType: kind } : {}) }, true); }
    catch (error) {
      if (ownCampusAll && ['CAMPUS_SCHOOL_REQUIRED','CAMPUS_SCHOOL_CHANGED','UNAUTHENTICATED','SECURITY_REAUTH_REQUIRED'].includes(error.code)) publicContent.delete(key);
      if (epoch === (publicEpoch.get(accountId) || 0) && error.code === 'PROFILE_NOT_FOUND') clearPublicAccount(accountId);
      throw error;
    }
    if (epoch !== (publicEpoch.get(accountId) || 0)) throw Object.assign(new Error('个人主页状态已变化'), { code: 'PROFILE_CHANGED' });
    if (ownCampusAll && school !== campusBookmarkSchool()) throw Object.assign(new Error('学校认证已变更'), { code: 'CAMPUS_SCHOOL_CHANGED' });
    if (ownCampusAll && (result.mine !== true || result.postType !== 'all')) throw new Error('校园圈创作数据来源不正确');
    if ((!mine && result.profileAccountId !== accountId) || (result.scope === 'campus') !== campus || !Array.isArray(result.items) || typeof result.hasMore !== 'boolean' || !Number.isSafeInteger(result.nextOffset)) throw new Error('个人主页服务需要更新，请部署 userService');
    if (removalVersion !== removals || campus && version !== campusFeedRevision) throw Object.assign(new Error('动态已更新，请刷新后重试'), { code: 'PROFILE_CHANGED' });
    if (campus) for (const row of result.items) {
      if (row.scope !== 'campus') continue;
      if (kind === 'album') rememberCampus({ _id: row.postId });
      else rememberCampus(row);
    }
    if (campus && mine && kind === 'posts') {
      if (campusPin && result.pinVersion < campusPin.pinVersion) Object.assign(result, campusPin);
      else campusPin = { pinnedPostId: result.pinnedPostId || '', pinVersion: result.pinVersion || 0 };
    }
    const scopedRows = result.items.filter(row => (row.scope === 'campus') === campus);
    const incoming = kind === 'album' ? scopedRows.filter(row => !deleted.has(row.postId)) : scopedRows.filter(row => !deleted.has(row._id)).map(row =>
      pendingReactions(before.get(row._id) !== revisions.get(row._id) && posts.has(row._id) ? previewPost(posts.get(row._id)) : row));
    const previous = publicContent.get(key);
    let items = offset && previous ? [...new Map([...previous.value.items, ...incoming].map(row => [row._id, row])).values()] : incoming;
    if (kind !== 'album') {
      items = orderProfileItems(items, kind === 'posts' ? result.pinnedPostId : '');
      for (const post of items) { posts.set(post._id, { ...post, content: post.fullContent || post.content }); postTimes.set(post._id, Date.now()); }
    }
    unavailablePublicAccounts.delete(accountId);
    const saved = { time: Date.now(), value: { ...result, items } }; publicContent.set(key, saved);
    if (publicContent.size > 64) publicContent.delete(publicContent.keys().next().value);
    return saved.value;
  });
}
function detail(id, force = false, campus = false) {
  session();
  if (!campus && campusPostIds.has(id)) return Promise.reject(Object.assign(new Error('动态不存在或已不可见'), { code: 'POST_NOT_FOUND' }));
  if (!campus || campusPostIds.has(id)) {
    try { unavailable(id); } catch (error) { return Promise.reject(error); }
  }
  if (!force && posts.has(id) && (posts.get(id).scope === 'campus') === campus && (!id.startsWith('n_') || (posts.get(id).detailReady && !posts.get(id).bodyMissing)) && Date.now() - postTimes.get(id) < TTL) return Promise.resolve(cachedPost(id));
  const blockVersion = blockRevision;
  return readDisplay(campus ? '' : 'post:' + id, `${campus ? 'campus-post' : 'post'}:${id}:${blockVersion}`, async () => {
    const revision = revisions.get(id);
    let result;
    try { result = await call('getSquarePost', { postId: id, ...(campus ? { campus: true } : {}) }); }
    catch (error) {
      if (error.code === 'POST_NOT_FOUND') {
        if (id.startsWith('n_')) { deleted.add(id); posts.delete(id); postTimes.delete(id); }
        else if (campusPostIds.has(id) === campus) removePost(id);
      }
      throw error;
    }
    if (!result.post || (result.post.scope === 'campus') !== campus) {
      throw Object.assign(new Error('动态不存在或已不可见'), { code: 'POST_NOT_FOUND' });
    }
    if (campus) rememberCampus(result.post);
    unavailable(id);
    if (blockedAccounts.has(result.post?.author?.accountId)) throw Object.assign(new Error('对方已被你拉黑'), { code: 'USER_BLOCKED' });
    if (!id.startsWith('n_') && blockVersion !== blockRevision) throw Object.assign(new Error('拉黑关系已更新，请重试'), { code: 'BLOCK_CHANGED' });
    if (revision !== revisions.get(id) && posts.has(id)) {
      if (!id.startsWith('n_')) return posts.get(id);
      const { liked, bookmarked, likeCount, replyCount } = posts.get(id);
      result.post = { ...result.post, liked, bookmarked, likeCount, replyCount };
    }
    updatePost(result.post);
    return posts.get(id);
  });
}
function listReplies(id, { offset = 0, force = false, sort = 'latest' } = {}) {
  return readComments(id, '', { offset, force, sort });
}
function listChildren(id, rootId, { offset = 0, force = false } = {}) {
  return readComments(id, rootId, { offset, force });
}
function readComments(id, rootId, { offset, force, sort }) {
  session();
  try { unavailable(id); } catch (error) { return Promise.reject(error); }
  if (rootId && deletedComments.has(rootId)) return Promise.reject(new Error('评论不存在或已不可见'));
  const hot = !rootId && sort === 'hot';
  const store = rootId ? children : hot ? hotReplies : replies, key = rootId ? `${id}:${rootId}` : id;
  const type = rootId ? 'listSquareReplyChildren' : 'listSquareReplies';
  const params = { postId: id, ...(rootId ? { rootId } : {}), ...(hot ? { sort: 'hot' } : {}) };
  if (!force && !offset && store.has(key) && Date.now() - store.get(key).time < TTL) return Promise.resolve(store.get(key));
  return readDisplay(hot || campusPostIds.has(id) ? '' : 'comments:' + key, `replies:${key}:${hot ? 'hot:' : ''}${offset}`, async () => {
    const revision = revisions.get(id);
    const versions = new Map(commentVersions);
    const beforeRemovals = commentRemovals;
    let result = await call(type, { ...params, offset });
    if (beforeRemovals !== commentRemovals) {
      const currentRemovals = commentRemovals;
      result = await call(type, { ...params, offset: 0 });
      offset = 0;
      if (currentRemovals !== commentRemovals) throw new Error('评论已更新，请重试');
    }
    unavailable(id);
    if (rootId && deletedComments.has(rootId)) throw new Error('评论不存在或已不可见');
    if (hot && result.sort !== 'hot') throw new Error('最热回复服务需要更新');
    const previous = store.get(key);
    const rows = result.items.map(row => pendingComment(versions.get(row._id) !== commentVersions.get(row._id) && comments.has(row._id) ? comments.get(row._id) : row));
    const value = { ...result, time: Date.now(), items: (offset || revision !== revisions.get(id)) && previous ? [...new Map([...previous.items, ...rows].map(item => [item._id, item])).values()] : rows };
    value.items = (rootId ? oldestComments : hot ? hottestComments : newestComments)(value.items.filter(row => !commentGone(row)));
    store.set(key, value);
    if (hot && store.size > 32) store.delete(store.keys().next().value);
    for (const row of value.items) comments.set(row._id, row);
    return value;
  });
}
async function prepareVideos(requestId, media, story = false, schoolId = '') {
  session();
  const owner = generation;
  for (const [index, item] of media.entries()) {
    if (item.type !== 'video') continue;
    session();
    if (generation !== owner) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    const input = { requestId, index, media: item, ...(story ? { scope: 'story' } : schoolId ? { scope: 'campus', schoolId } : {}) };
    const started = Date.now();
    try {
      await call('prepareSquareVideo', input, true);
    } catch (error) {
      if (error.code !== 'VIDEO_PREPARATION_UNCONFIRMED') throw error;
      // A transport error may precede the cloud function's final receipt.
      for (;;) {
        session();
        if (generation !== owner) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
        const state = await call('getSquareVideoPreparation', input, true);
        if (state.ready) break;
        if (Date.now() - started >= 55000) throw error;
        await new Promise(resolve => setTimeout(resolve, 2500));
      }
    }
  }
}
async function publish(content, requestId, images = [], declaration = 'none', quotePostId = '', media, repostPostId = '', destination, poll) {
  const schoolId = destination?.schoolId;
  const category = destination?.category;
  if (schoolId && campusBookmarkSchool() !== schoolId) throw Object.assign(new Error('学校认证已变更，请重新进入校园圈'), { code: 'CAMPUS_SCHOOL_CHANGED' });
  if (quotePostId && !/^p_[a-f0-9]{40}$/.test(quotePostId)) throw new Error('引用的动态无效');
  if (repostPostId && !/^p_[a-f0-9]{40}$/.test(repostPostId)) throw new Error('转发的动态无效');
  let result;
  try {
    const preparedVideos = (media || []).some(item => item.type === 'video');
    if (preparedVideos) await prepareVideos(requestId, media, false, schoolId);
    const action = schoolId ? 'publishCampusPost' : 'publishSquarePost';
    const request = { ...(schoolId ? { schoolId } : {}), ...(preparedVideos ? { preparedVideos } : {}), post: { content, requestId,
      ...(schoolId ? { scope: 'campus', campusSection: category, ...(destination.business ? { campusBusiness: destination.business } : {}) } : { scope: 'square', ...(poll ? { poll } : {}) }), ...(images.length ? { images } : {}), ...(media ? { media } : {}),
      ...(declaration !== 'none' ? { declaration } : {}), ...(quotePostId ? { quotePostId } : {}), ...(repostPostId ? { repostPostId } : {}) } };
    const legacyType = category === 'missed-connections' ? 'looking' : category === 'lost-found' ? 'lost' : '';
    session();
    const owner = generation;
    try { result = await call(action, request, true); }
    catch (error) {
      // 旧版在发布写入前拒绝缺少的类型字段，沿用原请求标识补上对应默认类型。
      if (!schoolId || !legacyType || repostPostId || destination.business ||
          error.code !== 'INVALID_CAMPUS_STATUS' || error.message !== '请选择发布类型') throw error;
      session();
      if (owner !== generation || schoolId !== campusBookmarkSchool()) throw error;
      result = await call(action, { ...request, post: { ...request.post, campusBusiness: { type: legacyType } } }, true);
    }
  } catch (error) {
    if (error.code !== 'VIDEO_PUBLICATION_UNCONFIRMED') throw error;
    try { result = await call('getSquarePublication', { requestId, ...(schoolId ? { scope: 'campus', schoolId } : {}) }, true); }
    catch (statusError) { if (statusError.code === 'SESSION_CHANGED') throw statusError; }
    if (!result?.post) throw error;
  }
  if (repostPostId && (!result?.post?.repostPostId || result.post.declaration !== 'repost')) throw new Error('转发未确认，请重试');
  revisions.set(result.post._id, ++mutation);
  updatePost(result.post, true);
  if (result.quotedPost) updatePost(result.quotedPost);
  if (schoolId) {
    campusFeedRevision++;
    videosRevision++;
    for (const [key, entry] of profileVideos) if (key.startsWith('campus:')) entry.time = 0;
    campusPublication = result.post;
    invalidateCampusStats();
    return result.post;
  }
  const added = result.post.repostPostId ? [] : (result.post.images || []).map((fileID, index) => ({ _id: `${result.post._id}_${index}`, postId: result.post._id, fileID, createdAt: result.post.createdAt, index }));
  if (added.length) {
    const previous = albumFeed && albumFeed.value;
    albumFeed = { time: 0, value: { items: [...added, ...(previous ? previous.items.filter(item => item.postId !== result.post._id) : [])],
      hasMore: previous ? previous.hasMore : true, nextOffset: previous ? previous.nextOffset + (previous.items.some(item => item.postId === result.post._id) ? 0 : 1) : 0 } };
  }
  if (!result.post.repostPostId && result.post.media?.some(item => item.type === 'video')) {
    videosRevision++;
    const cached = profileVideos.get('');
    if (cached) cached.time = 0;
  }
  published = true;
  saveConfirmedFeed(result.post);
  return result.post;
}
async function setCampusBusinessStatus(id, status, version) {
  session();
  const post = cachedPost(id), schoolId = campusBookmarkSchool();
  if (!schoolId || post?.scope !== 'campus' || !post.isOwn) throw new Error('这条动态无法管理');
  const result = await call('setCampusBusinessStatus', { postId: id, campus: true, schoolId, status, version }, true);
  if (schoolId !== campusBookmarkSchool() || result.postId !== id || !result.campusBusiness) throw new Error('校园动态状态读取失败');
  const latest = cachedPost(id);
  if (latest && result.campusBusiness.version >= (latest.campusBusiness?.version || 0)) {
    revisions.set(id, ++mutation);
    updatePost({ ...latest, campusBusiness: result.campusBusiness });
    for (const row of posts.values()) {
      if (row.scope !== 'campus' || !row.quote) continue;
      const quote = latestQuoteBusiness(row.quote);
      if (quote !== row.quote) updatePost({ ...row, quote });
    }
  }
  return cachedPost(id)?.campusBusiness || result.campusBusiness;
}

async function editPost(id, content, images = [], declaration = 'none', media, campusBusiness) {
  session();
  if (!/^p_[a-f0-9]{40}$/.test(id || '')) throw new Error('动态参数无效');
  const result = await call('editSquarePost', {
    post: {
      postId: id,
      content,
      ...(media ? { media } : { images }),
      declaration,
      ...(campusBusiness ? { campusBusiness } : {}),
    },
  }, true);
  revisions.set(result.post._id, ++mutation);
  // 原位更新所有已缓存列表与详情，不改变动态排序位置。
  updatePost(result.post, false);
  if (result.post.scope === 'campus') {
    videosRevision++;
    for (const [key, entry] of profileVideos) if (key.startsWith('campus:')) entry.time = 0;
    return result.post;
  }
  if (albumFeed) albumFeed.time = 0;
  const cachedVideos = profileVideos.get('');
  if (cachedVideos) { videosRevision++; cachedVideos.time = 0; }
  saveConfirmedFeed(result.post);
  return result.post;
}
function album({ force = false, offset = 0 } = {}) {
  session();
  if (!force && !offset && albumFeed && Date.now() - albumFeed.time < TTL) return Promise.resolve(albumFeed.value);
  return readDisplay('album', `album:${offset}`, async () => {
    const revision = mutation, beforeRemovals = removals;
    let result = await call('listSquareAlbum', { offset }, true);
    if (beforeRemovals !== removals) {
      const removalVersion = removals;
      result = await call('listSquareAlbum', { offset: 0 }, true); offset = 0;
      if (removalVersion !== removals) throw new Error('相册已更新，请刷新后重试');
    }
    const previous = albumFeed && albumFeed.value;
    const incoming = result.items.filter(item => !deleted.has(item.postId));
    const items = (offset || revision !== mutation) && previous ? [...new Map([...previous.items, ...incoming].map(item => [item._id, item])).values()] : incoming;
    albumFeed = { time: Date.now(), value: { ...result, items } };
    return albumFeed.value;
  });
}
function cachedProfileVideos(accountId = '', scope = 'square') {
  session();
  if (unavailablePublicAccounts.has(accountId) || blockedAccounts.has(accountId)) return null;
  return (scope === 'campus' ? profileVideos.get('campus:' + accountId) : restoreEntry(profileVideos, accountId, 'videos:' + accountId))?.value || null;
}
function listProfileVideos(accountId = '', { force = false, cursor = '', scope = 'square' } = {}) {
  session();
  const campus = scope === 'campus', key = campus ? 'campus:' + accountId : accountId;
  const cached = profileVideos.get(key);
  if (!force && !cursor && cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.value);
  const epoch = publicEpoch.get(accountId), revision = videosRevision;
  return readDisplay(campus ? '' : 'videos:' + accountId, `profile-videos:${key}:${cursor}:${epoch}:${revision}`, async () => {
    let result;
    try { result = await call('listSquareVideos', { cursor, ...(accountId ? { profileAccountId: accountId } : {}), ...(campus ? { scope, schoolId: campusBookmarkSchool() } : {}) }, true); }
    catch (error) {
      if (accountId && error.code === 'PROFILE_NOT_FOUND' && epoch === publicEpoch.get(accountId)) clearPublicAccount(accountId);
      throw error;
    }
    if (epoch !== publicEpoch.get(accountId) || (campus || !accountId) && revision !== videosRevision) {
      throw Object.assign(new Error('视频列表已变化，请刷新'), { code: 'PROFILE_CHANGED' });
    }
    if ((accountId && result.profileAccountId !== accountId) || !Array.isArray(result.items) ||
        typeof result.hasMore !== 'boolean' || typeof result.nextCursor !== 'string' ||
        result.hasMore !== Boolean(result.nextCursor) || (cursor && result.nextCursor === cursor)) throw new Error('视频列表暂不可用');
    if ((result.scope === 'campus') !== campus) throw new Error('视频列表暂不可用');
    const previous = profileVideos.get(key)?.value;
    if (cursor && previous?.nextCursor !== cursor) return previous;
    const incoming = result.items.filter(item => (item.scope === 'campus') === campus && !deleted.has(item.postId));
    if (campus) for (const row of incoming) rememberCampus({ _id: row.postId });
    const items = cursor ? [...new Map([...previous.items, ...incoming].map(item => [item._id, item])).values()] : incoming;
    const value = { items, hasMore: result.hasMore, nextCursor: result.nextCursor };
    unavailablePublicAccounts.delete(accountId);
    profileVideos.set(key, { time: cursor ? profileVideos.get(key).time : Date.now(), value });
    if (profileVideos.size > 64) profileVideos.delete(profileVideos.keys().next().value);
    return value;
  });
}
function react(id, kind, active, sourcePost) {
  session();
  if (!['like', 'bookmark'].includes(kind) || typeof active !== 'boolean') return Promise.reject(Object.assign(new Error('该互动功能暂未开放'), { code: 'INVALID_POST' }));
  if (!users.getCachedUser()) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  try { unavailable(id); } catch (error) { return Promise.reject(error); }
  const writes = kind === 'like' ? likeWrites : bookmarkWrites;
  const existing = writes.get(id);
  const write = existing || { confirmed: cachedPost(id) || sourcePost || null, version: generation };
  write.desired = active;
  writes.set(id, write);
  revisions.set(id, ++mutation);
  const cached = cachedPost(id) || write.confirmed;
  if (cached) updatePost(kind === 'like' ? likedPost(cached, active) : bookmarkedPost(cached, active));
  if (existing) return write.promise;
  write.promise = saveReaction(id, kind, writes, write);
  return write.promise;
}
async function saveReaction(id, kind, writes, write) {
  const isLike = kind === 'like', field = isLike ? 'liked' : 'bookmarked';
  const message = isLike ? '点赞状态未确认，请重试' : '书签状态未确认，请重试';
  const valid = () => { session(); return generation === write.version && writes.get(id) === write; };
  const merge = row => {
    const latest = posts.get(id);
    const fallbackCount = Math.max(0, (Number(latest?.bookmarkCount) || 0) + (latest && Boolean(latest.bookmarked) !== Boolean(row.bookmarked) ? (row.bookmarked ? 1 : -1) : 0));
    const bookmarkCount = Number.isSafeInteger(row.bookmarkCount) ? Math.max(0, row.bookmarkCount) : (latest ? fallbackCount : Math.max(0, Number(row.bookmarkCount) || (row.bookmarked ? 1 : 0)));
    return latest ? { ...latest, ...(isLike ? { liked: Boolean(row.liked), likeCount: row.likeCount || 0 }
      : { bookmarked: Boolean(row.bookmarked), bookmarkCount, bookmarkSortKey: row.bookmarkSortKey || '' }) } : row;
  };
  try {
    do {
      const target = write.desired;
      const result = await call('setSquareReaction', { postId: id, kind, active: target }, true);
      if (!valid()) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
      unavailable(id);
      if (!result.post || typeof result.post[field] !== 'boolean') throw new Error(message);
      if (campusPostIds.has(id)) {
        const schoolId = campusBookmarkSchool();
        if (isLike) invalidateCampusStats();
        else {
          campusFolderCache.delete(schoolId);
          campusFolderRevisions.set(schoolId, (campusFolderRevisions.get(schoolId) || 0) + 1);
        }
      } else if (isLike && !id.startsWith('n_')) invalidateOwnStats();
      else if (!isLike && !id.startsWith('n_')) invalidateBookmarkFolders();
      write.confirmed = merge(result.post);
      if (result.post[field] !== target) throw new Error(message);
      revisions.set(id, ++mutation);
      if (write.desired === result.post[field]) {
        writes.delete(id);
        updatePost(write.confirmed);
        return posts.get(id);
      }
      updatePost(write.confirmed);
    } while (valid());
  } catch (error) {
    if (valid()) {
      writes.delete(id);
      revisions.set(id, ++mutation);
      if (write.confirmed) updatePost(merge(write.confirmed));
      if (campusPostIds.has(id)) {
        for (const entry of campusFeeds.values()) entry.time = 0;
      } else {
        if (feed) feed.time = 0;
        if (ownFeed) ownFeed.time = 0;
        for (const cached of profileFeeds.values()) cached.time = 0;
      }
      postTimes.delete(id);
    }
    throw error;
  }
}
async function reply(id, content, requestId, replyToId, askAI = false, images = []) {
  if (!Array.isArray(images) || images.length > 3 || new Set(images).size !== images.length || images.some(file => typeof file !== 'string' || !file.startsWith('cloud://')))
    throw Object.assign(new Error('一次最多发送3张已上传图片'), { code: 'INVALID_IMAGES' });
  if (typeof content !== 'string' || !content.trim() && !images.length || Array.from(content).length > 300) throw Object.assign(new Error('评论最多输入300字（含空格、换行和标点）'), { code: 'INVALID_POST' });
  const result = await call('publishSquareReply', { post: { postId: id, content, requestId, scope: 'square', ...(replyToId ? { replyToId } : {}), ...(askAI === true ? { askAI: true } : {}), ...(images.length ? { images: [...images] } : {}) } }, true);
  unavailable(id);
  revisions.set(id, ++mutation);
  updatePost(result.post);
  const rootId = result.reply.rootId;
  const store = rootId ? children : replies, key = rootId ? `${id}:${rootId}` : id;
  const existing = store.get(key);
  if (existing) existing.items = (rootId ? oldestComments : newestComments)([...new Map([...existing.items, result.reply].map(item => [item._id, item])).values()]);
  else store.set(key, { items: [result.reply], hasMore: true, nextOffset: 0, time: 0 });
  result.reply = pendingComment(result.reply);
  saveComment(result.reply, true);
  const ranked = !rootId && hotReplies.get(id);
  if (ranked) {
    ranked.items = hottestComments([...ranked.items.filter(row => row._id !== result.reply._id), result.reply]);
    ranked.time = 0;
  }
  if (result.root) { result.root = pendingComment(result.root); saveComment(result.root, true); }
  if (!id.startsWith('n_')) historyChanged(true);
  saveConfirmedFeed(result.post);
  return result;
}
function processAIReply(id, replyId) {
  session();
  if (deletedComments.has(replyId)) return Promise.reject(new Error('评论不存在或已不可见'));
  if (aiWrites.has(replyId)) return aiWrites.get(replyId);
  const version = generation, beforeRemovals = commentRemovals;
  const request = call('processSquareAIReply', { postId: id, replyId }, true).then(async result => {
    unavailable(id);
    if ([result.target, result.root, result.reply].filter(Boolean).some(commentGone)) throw new Error('评论不存在或已不可见');
    if (beforeRemovals !== commentRemovals) {
      // 删除与生成交错时重新取任务的已完成结果，不沿用删除前的数量快照。
      const removalVersion = commentRemovals, created = result.created;
      result = { ...await call('processSquareAIReply', { postId: id, replyId }, true), created };
      unavailable(id);
      if (removalVersion !== commentRemovals || [result.target, result.root, result.reply].filter(Boolean).some(commentGone)) throw new Error('评论已更新，请重试');
    }
    revisions.set(id, ++mutation);
    const before = cachedPost(id);
    if (result.post) updatePost({ ...result.post, replyCount: Math.max(result.post.replyCount || 0, before && before.replyCount || 0) });
    for (const row of [result.target, result.root].filter(Boolean)) saveComment(pendingComment({ ...row,
      replyCount: Math.max(row.replyCount || 0, comments.get(row._id) && comments.get(row._id).replyCount || 0) }), true, true);
    if (result.reply) {
      const row = pendingComment(result.reply), key = `${id}:${row.rootId}`, previous = children.get(key);
      children.set(key, { ...(previous || { hasMore: true, nextOffset: 0, time: 0 }),
        items: oldestComments([...new Map([...(previous ? previous.items : []), row].map(item => [item._id, item])).values()]) });
      saveComment(row, true);
      if (result.created && row.author?.isAI && row.author.accountId) historyChanged(true);
      for (const listener of aiListeners) { try { listener({ postId: id, ...result, reply: row }); } catch (error) { /* 页面展示不影响已提交回复。 */ } }
    }
    return result;
  }).catch(error => {
    session();
    if (generation === version && !deleted.has(id) && error.code !== 'SESSION_CHANGED') {
      const row = comments.get(replyId);
      if (row) saveComment({ ...row, aiStatus: 'failed', aiCanRetry: true, aiMessage: error.message || 'AI 请求失败，请重试' }, true, true);
    }
    throw error;
  }).finally(() => {
    session();
    if (generation === version && users.invalidateAIUsage) users.invalidateAIUsage();
    if (aiWrites.get(replyId) === request) aiWrites.delete(replyId);
  });
  aiWrites.set(replyId, request);
  return request;
}
function warmReplyChildren(id, rows) {
  session();
  // 只预取最靠前的两个回复组，展开时复用同一请求，不为所有评论建请求。
  for (const row of rows.filter(row => !row.folded && row.replyCount > 0).slice(0, 2)) listChildren(id, row._id).catch(() => {});
}
function commentState(id, replyId, kind, active, sourceRow) {
  session();
  if (!['like', 'fold'].includes(kind) || typeof active !== 'boolean') return Promise.reject(new Error('评论操作参数不正确'));
  if (!users.getCachedUser()) return Promise.reject(Object.assign(new Error('请先登录'), { code: 'UNAUTHENTICATED' }));
  try { unavailable(id); } catch (error) { return Promise.reject(error); }
  const existing = commentWrites.get(replyId), row = comments.get(replyId) || sourceRow;
  if (deletedComments.has(replyId) || row && commentGone(row)) return Promise.reject(new Error('评论不存在或已不可见'));
  if (!row) return call('setSquareCommentState', { postId: id, replyId, kind, active }, true).then(result => {
    unavailable(id); saveComment(result.reply, true, true); return result.reply;
  });
  const write = existing || { confirmed: row, version: generation, postId: id, initial: { kind, active } };
  const optimistic = reactComment(row, kind, active);
  write.desired = { liked: optimistic.liked, folded: optimistic.folded };
  commentWrites.set(replyId, write);
  saveComment(optimistic, true, true);
  if (existing) return write.promise;
  write.promise = saveCommentState(replyId, write);
  return write.promise;
}
async function saveCommentState(replyId, write) {
  const valid = () => { session(); return generation === write.version && commentWrites.get(replyId) === write; };
  let first = true;
  try {
    while (valid()) {
      const target = { ...write.desired };
      const kind = Boolean(write.confirmed.liked) !== target.liked ? 'like' : Boolean(write.confirmed.folded) !== target.folded ? 'fold' : first ? write.initial.kind : '';
      if (!kind) break;
      const active = kind === 'like' ? target.liked : target.folded;
      first = false;
      const result = await call('setSquareCommentState', { postId: write.postId, replyId, kind, active }, true);
      if (!valid()) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
      unavailable(write.postId);
      const row = result.reply;
      if (!row || row._id !== replyId || Boolean(row[kind === 'like' ? 'liked' : 'folded']) !== active || kind === 'like' && active && row.folded) throw new Error('评论状态未确认，请重试');
      write.confirmed = { ...(comments.get(replyId) || write.confirmed), liked: Boolean(row.liked), folded: Boolean(row.folded), likeCount: row.likeCount || 0 };
      saveComment(projectComment(write.confirmed, write.desired), true, true);
    }
    if (!valid()) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    commentWrites.delete(replyId);
    saveComment(write.confirmed, true, true);
    historyChanged(true);
    return write.confirmed;
  } catch (error) {
    if (valid()) {
      commentWrites.delete(replyId);
      if (!deleted.has(write.postId)) {
        const latest = comments.get(replyId) || write.confirmed;
        saveComment({ ...latest, liked: Boolean(write.confirmed.liked), folded: Boolean(write.confirmed.folded), likeCount: write.confirmed.likeCount || 0 }, true, true);
      } else comments.delete(replyId);
      if (replies.has(write.postId)) replies.get(write.postId).time = 0;
      for (const [key, cached] of children) if (key.startsWith(`${write.postId}:`)) cached.time = 0;
    }
    throw error;
  }
}
async function deletePost(id) {
  const result = await call('deleteSquarePost', { postId: id }, true);
  if (result.deletedId !== id) throw new Error('删除未确认，请重试');
  removePost(id, true);
  if (result.quotedPost) updatePost(result.quotedPost);
  if (!campusPostIds.has(id)) saveConfirmedFeed();
  return id;
}
async function setProfilePin(id, pinned) {
  session(); unavailable(id);
  if (pinWrite) throw new Error('正在更新置顶，请稍候');
  const ticket = {}; pinWrite = ticket;
  try {
    const result = await call('setSquareProfilePin', { postId: id, pinned }, true);
    unavailable(id);
    if (!result.post || result.post._id !== id || result.pinnedPostId !== (pinned ? id : '')) throw new Error('置顶未确认，请重试');
    const campus = result.post.scope === 'campus';
    const previous = campus ? campusPin : profilePin;
    if (previous && previous.pinVersion > result.pinVersion) throw Object.assign(new Error('置顶状态已变化，请刷新后重试'), { code: 'PIN_CHANGED' });
    if (campus) campusPin = { pinnedPostId: result.pinnedPostId, pinVersion: result.pinVersion };
    else { pinRevision++; saveProfilePin(result); }
    updatePost(result.post);
    const cached = campus ? publicContent.get('campus::posts') : profileFeeds.get('posts');
    if (cached) {
      if (campus) Object.assign(cached.value, campusPin);
      if (!cached.value.items.some(row => row._id === id)) cached.value.items.push(previewPost(result.post));
      cached.value.items = orderProfileItems(cached.value.items, result.pinnedPostId);
      cached.time = 0;
    }
    return campus ? campusPin : profilePin;
  } finally { if (pinWrite === ticket) pinWrite = null; }
}
async function deleteReply(id, replyId) {
  const result = await call('deleteSquareReply', { postId: id, replyId }, true);
  if (result.deletedId !== replyId || !result.post) throw new Error('删除未确认，请重试');
  unavailable(id);
  deletedComments.add(replyId); commentRemovals += 1;
  if (!id.startsWith('n_')) {
    for (const history of [ownHistory, ...publicHistories.values(), ...campusHistories.values()].filter(Boolean)) history.value.items = history.value.items.filter(item => !commentGone(item.reply)).map(item =>
      item.context._id === replyId ? { ...item, context: { unavailable: true } } : item);
    historyChanged(true);
  }
  revisions.set(id, ++mutation);
  for (const [key, row] of comments) if (commentGone(row)) {
    comments.delete(key); commentWrites.delete(key); commentVersions.set(key, ++mutation);
  }
  for (const [key, cached] of [...replies, ...hotReplies, ...children]) {
    const removed = cached.items.filter(row => commentGone(row)).length;
    cached.items = cached.items.filter(row => !commentGone(row));
    cached.nextOffset = Math.max(0, cached.nextOffset - removed); cached.time = 0;
    if (!result.rootId && key === `${id}:${replyId}`) children.delete(key);
  }
  updatePost(result.post);
  if (result.root) saveComment(pendingComment(result.root), true, true);
  for (const listener of commentListeners) {
    try { listener({ _id: replyId, rootId: result.rootId || '', postId: id, status: 'deleted' }); } catch (error) { /* 页面展示不影响删除提交。 */ }
  }
  return result;
}
function reportReply(id, replyId, reason) { return call('reportSquareReply', { postId: id, replyId, reason }, true); }
function reportUser(accountId, reason) { return call('reportSquareUser', { accountId, reason }, true); }
function optimizeContent(content, images = []) {
  session();
  if (typeof content !== 'string' || Array.from(content).length > 150 || !Array.isArray(images) || images.length > 9 ||
    new Set(images).size !== images.length || images.some(file => typeof file !== 'string' || !file.startsWith('cloud://')) || !content.trim() && !images.length)
    throw new Error('请写入150字以内的文案或选择图片');
  images = [...images];
  const version = generation;
  return merged(`polish:${JSON.stringify([content, images])}`, async () => {
    try {
    const result = await call('optimizeSquareContent', { content, ...(images.length ? { images } : {}) }, true);
    if (!result || typeof result.content !== 'string' || !result.content.trim()) throw new Error('暂未生成优化内容，请重试');
    return Array.from(result.content).slice(0, 150).join('');
    } finally { session(); if (generation === version && users.invalidateAIUsage) users.invalidateAIUsage(); }
  });
}
async function reportPost(id, reason) {
  return call('reportSquarePost', { postId: id, reason }, true);
}
function consumePublication() { session(); const value = published; published = false; return value; }
function getCampusProfileStats(accountId, force = false) {
  session();
  const schoolId = campusBookmarkSchool(), saved = campusStats.get(accountId);
  if (!force && saved && Date.now() - saved.time < TTL) return Promise.resolve(saved.value);
  const revision = campusStatsRevision;
  return merged('campus-stats:' + accountId + ':' + revision, async () => {
    const result = await requestCampus('getSquarePublicProfile', { scope: 'campus', accountId }, schoolId);
    if (revision !== campusStatsRevision || result.scope !== 'campus') throw new Error('校园统计已更新');
    if (campusStats.size >= 32) campusStats.delete(campusStats.keys().next().value);
    campusStats.set(accountId, { time: Date.now(), value: result.profile });
    return result.profile;
  });
}
function votePoll(id, optionIndex) {
  session();
  if (!/^p_[a-f0-9]{40}$/.test(id || '')) return Promise.reject(new Error('投票动态无效'));
  if (!Number.isSafeInteger(optionIndex) || optionIndex < 0 || optionIndex > 3) return Promise.reject(new Error('请选择有效的投票选项'));
  if (pollWrites.has(id)) return pollWrites.get(id);
  const version = generation;
  const task = (async () => {
    const result = await call('voteSquarePoll', { postId: id, optionIndex }, true);
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    if (!result?.post?.poll) throw new Error('投票状态未确认，请重试');
    revisions.set(id, ++mutation);
    updatePost(result.post);
    for (const row of posts.values()) {
      if (row.scope === 'campus' || !row.quote) continue;
      const quote = latestQuoteBusiness(row.quote);
      if (quote !== row.quote) updatePost({ ...row, quote });
    }
    saveConfirmedFeed(result.post);
    return cachedPost(id) || result.post;
  })().finally(() => {
    if (pollWrites.get(id) === task) pollWrites.delete(id);
  });
  pollWrites.set(id, task);
  return task;
}

function cachedPollNotifications() {
  session();
  return pollNotificationsCache?.value || null;
}

function listPollNotifications({ force = false } = {}) {
  session();
  const cached = pollNotificationsCache;
  if (!force && cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.value);
  const revision = pollNotificationsRevision;
  const version = generation;
  return merged(`poll-notifs:${revision}`, async () => {
    const result = await call('listSquarePollNotifications', {}, true);
    session();
    if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
    const value = {
      items: Array.isArray(result?.items) ? result.items : [],
      unreadCount: Math.max(0, Number(result?.unreadCount) || 0),
    };
    if (revision === pollNotificationsRevision) {
      pollNotificationsCache = { time: Date.now(), value };
    }
    return value;
  });
}

async function markPollNotificationsRead(postIds = []) {
  session();
  const ids = [...new Set((Array.isArray(postIds) ? postIds : []).filter(id => /^p_[a-f0-9]{40}$/.test(id || '')))];
  if (!ids.length) return { updated: 0 };
  const version = generation;
  pollNotificationsRevision++;
  if (pollNotificationsCache?.value) {
    const idSet = new Set(ids);
    const items = pollNotificationsCache.value.items.map(item => (idSet.has(item.postId) ? { ...item, read: true } : item));
    pollNotificationsCache = {
      time: pollNotificationsCache.time,
      value: { items, unreadCount: items.filter(item => !item.read).length },
    };
  }
  const result = await call('markSquarePollNotificationsRead', { postIds: ids }, true);
  session();
  if (version !== generation) throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
  return result;
}

module.exports = { followSnapshot, isFeedFresh, setCampusBusinessStatus, votePoll, cachedPollNotifications, listPollNotifications, markPollNotificationsRead, getCampusProfileStats, renewCampusMedia, isCampusPost, consumeCampusPublication, isCampusFresh, cachedCampus, listCampus, isNewsFresh, cachedHistoryPosts, prepareVideos, cachedNews, listNews, cachedNewsTranslation, translateNews, cachedSearch, searchContent, setBlock, cachedBlockedUsers, getBlockedUsers, isBlocked, rememberBlock, visiblePosts, subscribeFollow, cachedFollowState, cachedFollowProfile, getFollowProfile, getFollowStates, setFollow, cachedFollowingFeed, listFollowing, clearPublicAccount, cachedPublicContent, listPublicContent, cachedProfileReplies, cachedProfilePin, setProfilePin, cachedOwnReplies, listOwnReplies, subscribeHistory, replyContext, replyWindow, cachedOwnStats, getOwnStats, subscribeOwnStats, cachedFeed, cachedOwnFeed, cachedAlbum, album, cachedProfileVideos, listProfileVideos, cachedPost, cachedReplies, cachedChildren, cachedComment, subscribePost, subscribeComment, subscribeAI, processAIReply, warmReplyChildren, consumePublication, list, listLikedPosts, listBookmarkedPosts, cachedBookmarkedPosts, cachedBookmarkFolders, invalidateBookmarkFolders, listBookmarkFolders, createBookmarkFolder, renameBookmarkFolder, setDefaultBookmarkFolder, deleteBookmarkFolder, detail, listReplies, listChildren, commentState, publish, editPost, react, reply, deletePost, reportPost, reportUser, deleteReply, reportReply, optimizeContent };
