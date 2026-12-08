const crypto = require('crypto');

const STORY_VISIBILITY_HOURS = [24, 72, 168];
const STORY_EXPIRY_TRIGGER = 'expireStories';
const HOUR_MS = 60 * 60 * 1000;
const STORY_ACTIONS = [
  'listStories',
  'publishStory',
  'markStoryViewed',
  'toggleStoryLike',
  'deleteStory',
  'listStoryViewers',
];
const STORY_CODES = ['INVALID_STORY', 'STORY_NOT_FOUND'];

const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function storyVisibilityHours(user) {
  const hours = user.storyVisibilityHours;
  return STORY_VISIBILITY_HOURS.includes(hours) ? hours : STORY_VISIBILITY_HOURS[0];
}

async function expireStories(db, now = Date.now()) {
  const posts = db.collection('square_posts');
  const due = { scope: 'story', status: 'published', expiresAt: db.command.lte(now) };
  const batchSize = 100;
  let deleted = 0;
  // 每次触发限制工作量，剩余记录在下一轮继续处理。
  for (let batch = 0; batch < 5; batch++) {
    const { data } = await posts.where(due).orderBy('expiresAt', 'asc').limit(batchSize).get();
    if (!data.length) break;
    const { stats } = await posts.where({ ...due, _id: db.command.in(data.map(row => row._id)) })
      .update({ data: { status: 'deleted', deletedAt: now } });
    deleted += stats.updated;
    if (data.length < batchSize) break;
  }
  return { deleted };
}

function validateStoryId(value) {
  if (typeof value !== 'string' || !/^st_[a-f0-9]{40}$/.test(value)) {
    fail('STORY_NOT_FOUND', '时刻不存在或已过期');
  }
  return value;
}

function validateCaption(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') fail('INVALID_STORY', '时刻文案格式不正确');
  const trimmed = value.replace(/\r\n?/g, '\n').trim();
  if (Array.from(trimmed).length > 80 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(trimmed)) {
    fail('INVALID_STORY', '时刻配文最多 80 个字');
  }
  return trimmed;
}

function createStories(db, deps) {
  const { active, author, profilesFor, readFollowEdges, imageFiles, publishImages, checkText } = deps;
  const _ = db.command;
  const posts = db.collection('square_posts');
  const interactions = db.collection('square_interactions');

  async function canViewStory(row, user) {
    if (!user) return false;
    if (row.authorId === user._id) return true;
    const profileMap = await profilesFor([row.authorId]);
    const profile = profileMap.get(row.authorId);
    const accountId = (profile && profile.accountId) || row.authorAccountId || '';
    if (!accountId || typeof readFollowEdges !== 'function') return false;
    const edges = await readFollowEdges(user, [accountId]);
    const edge = edges.get(accountId);
    return Boolean(edge && edge.active && !edge.blocked);
  }

  async function getActiveStory(storyId) {
    const id = validateStoryId(storyId);
    const res = await posts.doc(id).get().catch(() => ({ data: null }));
    const row = res && res.data;
    if (!row || row.scope !== 'story' || row.status !== 'published' || !(row.expiresAt > Date.now())) {
      fail('STORY_NOT_FOUND', '时刻不存在或已过期');
    }
    return row;
  }

  async function listStories(user) {
    const now = Date.now();
    if (!user) return { groups: [], now };
    const res = await posts
      .where({ scope: 'story', status: 'published', expiresAt: _.gt(now) })
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    let rows = Array.isArray(res.data) ? res.data : [];
    if (!rows.length) return { groups: [], now };

    const allAuthorIds = [...new Set(rows.map(r => r.authorId).filter(Boolean))];
    const profileMap = await profilesFor(allAuthorIds);

    // 仅展示本人与已关注（且未拉黑）用户的时刻，符合 Instagram 规则。
    const otherAccountIds = [...new Set(
      allAuthorIds
        .filter(aId => aId !== user._id)
        .map(aId => (profileMap.get(aId) && profileMap.get(aId).accountId) || '')
        .filter(Boolean)
    )];
    const edges = otherAccountIds.length && typeof readFollowEdges === 'function'
      ? await readFollowEdges(user, otherAccountIds)
      : new Map();
    const visibleAuthors = new Set([user._id]);
    for (const aId of allAuthorIds) {
      if (aId === user._id) continue;
      const profile = profileMap.get(aId);
      const accountId = profile && profile.accountId;
      const edge = accountId ? edges.get(accountId) : null;
      if (edge && edge.active && !edge.blocked) visibleAuthors.add(aId);
    }

    rows = rows.filter(r => visibleAuthors.has(r.authorId));
    if (!rows.length) return { groups: [], now };

    const storyIds = rows.map(r => r._id);
    const [viewRes, likeRes] = await Promise.all([
      interactions.where({ userId: user._id, kind: 'story_view', postId: _.in(storyIds) }).limit(200).get().catch(() => ({ data: [] })),
      interactions.where({ userId: user._id, kind: 'story_like', postId: _.in(storyIds) }).limit(200).get().catch(() => ({ data: [] })),
    ]);

    const viewedSet = new Set((viewRes.data || []).map(r => r.postId));
    const likedSet = new Set((likeRes.data || []).map(r => r.postId));

    const byAuthor = new Map();
    for (const row of rows) {
      const aId = row.authorId;
      if (!aId) continue;
      const isOwn = Boolean(user && user._id === aId);
      const item = {
        _id: row._id,
        imageFileID: row.imageFileID || (row.images && row.images[0]) || '',
        ...(row.videoFileID ? { videoFileID: row.videoFileID, width: row.width, height: row.height } : {}),
        caption: row.caption || '',
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        viewCount: Math.max(0, Number(row.viewCount) || 0),
        likeCount: Math.max(0, Number(row.likeCount) || 0),
        viewed: isOwn ? true : viewedSet.has(row._id),
        liked: likedSet.has(row._id),
        isOwn,
      };
      if (!byAuthor.has(aId)) {
        const profile = profileMap.get(aId) || author(null);
        byAuthor.set(aId, {
          authorId: aId,
          accountId: profile.accountId || row.authorAccountId || '',
          author: profile,
          isOwn,
          latestAt: row.createdAt,
          hasUnseen: !item.viewed,
          items: [item],
        });
      } else {
        const group = byAuthor.get(aId);
        group.items.push(item);
        if (row.createdAt > group.latestAt) group.latestAt = row.createdAt;
        if (!item.viewed) group.hasUnseen = true;
      }
    }

    const groups = [...byAuthor.values()];
    for (const group of groups) {
      // 同一用户的多条时刻按发布时间倒序播放（越新的时刻优先显示）。
      group.items.sort((a, b) => b.createdAt - a.createdAt);
    }
    // 排序规则与 Instagram 一致：自己首位 -> 有未看时刻的用户（按最新倒序） -> 全部已看用户（按最新倒序）。
    groups.sort((a, b) => {
      if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestAt - a.latestAt;
    });

    return { groups, now };
  }

  async function publishStory(event, user, identity) {
    active(user);
    const caption = validateCaption(event.caption);
    const video = event.media === undefined ? null : deps.postMedia([event.media], user, identity)[0];
    if (video && (video.type !== 'video' || event.imageFileID !== undefined)) fail('INVALID_STORY', '一次只能发布一段时刻视频');
    const rawImages = video ? (video.poster ? [video.poster] : []) : imageFiles([event.imageFileID], user, identity, 1);
    if (caption) {
      await checkText(caption, user, identity);
    }
    const now = Date.now();
    const token = typeof event.requestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(event.requestId)
      ? event.requestId
      : `${now}_${Math.random().toString(36).slice(2, 10)}`;
    const storyId = `st_${hash(`${user._id}:story:${token}`).slice(0, 40)}`;
    const previous = (await posts.doc(storyId).get()).data;
    function result(row) {
      if (row.authorId !== user._id || row.scope !== 'story' || row.status !== 'published' || row.expiresAt <= Date.now()) fail('INVALID_STORY', '时刻已失效');
      if (row.caption !== caption || (row.videoSource || '') !== (video?.fileID || '')) fail('INVALID_STORY', '该发布请求已被使用');
      const { _id, imageFileID, videoFileID, width, height, createdAt, expiresAt, viewCount, likeCount } = row;
      return { story: { _id, imageFileID, ...(videoFileID ? { videoFileID, width, height } : {}), caption, createdAt, expiresAt, viewCount, likeCount, viewed: true, liked: false, isOwn: true } };
    }
    if (previous) return result(previous);
    const [imageFileID = ''] = rawImages.length ? await publishImages(rawImages, user._id, storyId, identity) : [];
    const row = await db.runTransaction(async tx => {
      const owner = (await tx.collection('users').doc(user._id).get()).data;
      active(owner);
      const records = tx.collection('square_posts');
      const ref = records.doc(storyId);
      const existing = (await ref.get()).data;
      if (existing) return existing;
      let videoFields = {};
      if (video) {
        const receipt = deps.videoReceipt(storyId, 0, video.fileID, records);
        const prepared = (await receipt.get()).data;
        if (prepared?.authorId !== user._id || prepared.status !== 'video_prepared' || !prepared.video?.fileID) fail('INVALID_STORY', '视频尚未准备完成，请重试');
        videoFields = { videoFileID: prepared.video.fileID, width: prepared.video.width, height: prepared.video.height, videoSource: video.fileID };
        await receipt.remove();
      }
      const createdAt = Date.now();
      const doc = { scope: 'story', status: 'published', authorId: user._id, authorAccountId: user.accountId || '',
        imageFileID, images: video ? [] : [imageFileID], ...videoFields, caption, createdAt,
        expiresAt: createdAt + storyVisibilityHours(owner) * HOUR_MS, viewCount: 0, likeCount: 0 };
      await ref.set({ data: doc });
      return { ...doc, _id: storyId };
    });
    return result(row.result || row);
  }

  async function markStoryViewed(event, user) {
    active(user);
    const row = await getActiveStory(event.storyId);
    if (row.authorId === user._id) return { viewed: true, viewCount: Math.max(0, Number(row.viewCount) || 0) };
    if (!(await canViewStory(row, user))) fail('STORY_NOT_FOUND', '时刻不存在或已过期');
    const interactionId = `sv_${hash(`${row._id}:${user._id}`).slice(0, 40)}`;
    const existing = await interactions.doc(interactionId).get().catch(() => ({ data: null }));
    if (existing && existing.data) {
      return { viewed: true, viewCount: Math.max(0, Number(row.viewCount) || 0) };
    }
    const now = Date.now();
    try {
      await interactions.add({
        data: {
          _id: interactionId,
          postId: row._id,
          userId: user._id,
          kind: 'story_view',
          createdAt: now,
        },
      });
      await posts.doc(row._id).update({ data: { viewCount: _.inc(1) } });
      return { viewed: true, viewCount: Math.max(0, Number(row.viewCount) || 0) + 1 };
    } catch (_) {
      return { viewed: true, viewCount: Math.max(0, Number(row.viewCount) || 0) };
    }
  }

  async function toggleStoryLike(event, user) {
    active(user);
    const row = await getActiveStory(event.storyId);
    if (!(await canViewStory(row, user))) fail('STORY_NOT_FOUND', '时刻不存在或已过期');
    const desired = Boolean(event.active);
    const interactionId = `sl_${hash(`${row._id}:${user._id}`).slice(0, 40)}`;
    const existing = await interactions.doc(interactionId).get().catch(() => ({ data: null }));
    const hasLike = Boolean(existing && existing.data);
    let likeCount = Math.max(0, Number(row.likeCount) || 0);

    if (desired && !hasLike) {
      await interactions.add({
        data: {
          _id: interactionId,
          postId: row._id,
          userId: user._id,
          kind: 'story_like',
          createdAt: Date.now(),
        },
      }).catch(() => {});
      await posts.doc(row._id).update({ data: { likeCount: _.inc(1) } });
      likeCount += 1;
    } else if (!desired && hasLike) {
      await interactions.doc(interactionId).remove().catch(() => {});
      likeCount = Math.max(0, likeCount - 1);
      await posts.doc(row._id).update({ data: { likeCount } });
    }
    return { liked: desired, likeCount };
  }

  async function deleteStory(event, user) {
    active(user);
    const id = validateStoryId(event.storyId);
    const res = await posts.doc(id).get().catch(() => ({ data: null }));
    const row = res && res.data;
    if (!row || row.scope !== 'story' || row.status !== 'published') {
      return { deleted: true, storyId: id };
    }
    if (row.authorId !== user._id) {
      fail('FORBIDDEN', '只能删除自己的时刻');
    }
    await posts.where({ _id: id, authorId: user._id, scope: 'story', status: 'published' })
      .update({ data: { status: 'deleted', deletedAt: Date.now() } });
    return { deleted: true, storyId: id };
  }

  async function listStoryViewers(event, user) {
    active(user);
    const row = await getActiveStory(event.storyId);
    if (row.authorId !== user._id) fail('FORBIDDEN', '仅时刻作者可查看浏览记录');
    const [viewRes, likeRes] = await Promise.all([
      interactions.where({ postId: row._id, kind: 'story_view' }).orderBy('createdAt', 'desc').limit(100).get(),
      interactions.where({ postId: row._id, kind: 'story_like' }).limit(100).get(),
    ]);
    const views = Array.isArray(viewRes.data) ? viewRes.data : [];
    const likedUsers = new Set((likeRes.data || []).map(r => r.userId));
    const userIds = [...new Set(views.map(v => v.userId).filter(Boolean))];
    const profileMap = userIds.length ? await profilesFor(userIds) : new Map();
    const viewers = views.map(v => ({
      userId: v.userId,
      viewedAt: v.createdAt,
      liked: likedUsers.has(v.userId),
      user: profileMap.get(v.userId) || author(null),
    }));
    return { viewers, total: viewers.length };
  }

  return async function handleStories(action, event, user, identity) {
    if (action === 'listStories') return listStories(user);
    if (action === 'publishStory') return publishStory(event, user, identity);
    if (action === 'markStoryViewed') return markStoryViewed(event, user);
    if (action === 'toggleStoryLike') return toggleStoryLike(event, user);
    if (action === 'deleteStory') return deleteStory(event, user);
    if (action === 'listStoryViewers') return listStoryViewers(event, user);
    fail('INVALID_ACTION', '未知的时刻操作');
  };
}

module.exports = { STORY_ACTIONS, STORY_CODES, STORY_VISIBILITY_HOURS, STORY_EXPIRY_TRIGGER, storyVisibilityHours, expireStories, createStories };
