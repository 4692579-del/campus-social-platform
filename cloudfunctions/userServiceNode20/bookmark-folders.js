const crypto = require('crypto');

const MAX_FOLDERS = 5;
const DEFAULT_FOLDER_ID = 'default';
const DEFAULT_FOLDER_NAME = '默认收藏夹';
const squareFolderActions = [
  'listBookmarkFolders',
  'createBookmarkFolder',
  'renameBookmarkFolder',
  'setDefaultBookmarkFolder',
  'deleteBookmarkFolder',
];
const campusFolderActions = new Map(squareFolderActions.map(action => [action.replace('BookmarkFolder', 'CampusBookmarkFolder'), action]));
campusFolderActions.set('listCampusBookmarkedPosts', 'listCampusBookmarkedPosts');
const FOLDER_ACTIONS = [...squareFolderActions, ...campusFolderActions.keys()];
const FOLDER_CODES = ['INVALID_FOLDER', 'FOLDER_NOT_FOUND', 'FOLDER_LIMIT', 'FOLDER_LAST', 'CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED'];

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function validateFolderName(raw) {
  if (typeof raw !== 'string') fail('INVALID_FOLDER', '请输入收藏夹名称');
  const name = raw.replace(/\r\n?/g, ' ').trim();
  const len = Array.from(name).length;
  if (!len || len > 16 || /[\u0000-\u001f\u007f]/.test(name)) {
    fail('INVALID_FOLDER', '收藏夹名称需为 1—16 个字');
  }
  return name;
}

function normalizeUserFolders(user, initialId = DEFAULT_FOLDER_ID) {
  const raw = Array.isArray(user && user.bookmarkFolders) ? user.bookmarkFolders : [];
  const seen = new Set();
  const folders = [];
  for (const item of raw) {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : DEFAULT_FOLDER_NAME;
    seen.add(item.id);
    folders.push({
      id: item.id,
      name,
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
    });
    if (folders.length >= MAX_FOLDERS) break;
  }
  if (!folders.length) {
    folders.push({ id: initialId, name: DEFAULT_FOLDER_NAME, createdAt: 0 });
  }
  const rawDefault = typeof (user && user.defaultBookmarkFolderId) === 'string' ? user.defaultBookmarkFolderId : '';
  const defaultFolderId = folders.some(f => f.id === rawDefault) ? rawDefault : folders[0].id;
  return { folders, defaultFolderId };
}

function resolveDefaultFolderId(user) {
  return normalizeUserFolders(user).defaultFolderId;
}

function resolveBookmarkFolderId(stateRow, folderIds, defaultFolderId) {
  const fid = stateRow && typeof stateRow.folderId === 'string' ? stateRow.folderId : '';
  if (fid && folderIds.has(fid)) return fid;
  // Legacy bookmarks without folderId belong to 'default' if it still exists, otherwise current default
  if (folderIds.has(DEFAULT_FOLDER_ID)) return DEFAULT_FOLDER_ID;
  return defaultFolderId;
}

function createBookmarkFolders(db, { active, excludeBlockedPosts, present }) {
  const users = db.collection('users');
  const reactions = db.collection('square_interactions');
  const posts = db.collection('square_posts');

  async function buildFolderList(user, scope, folderState, schoolId) {
    const latest = (await users.doc(user._id).get()).data;
    active(latest);
    const { folders, defaultFolderId } = folderState ? folderState(latest) : normalizeUserFolders(latest);
    const folderIds = new Set(folders.map(f => f.id));

    // Read active bookmarks (up to 100 most recent) to compute folder counts & cover collages
    const { data: states } = await reactions.where({
      userId: user._id,
      active: true,
      kind: schoolId ? 'campus-bookmark' : 'bookmark', ...(schoolId ? { schoolId } : {}),
    }).orderBy('bookmarkSortKey', 'desc').limit(100).get();

    const byFolder = new Map(folders.map(f => [f.id, []]));
    const postIds = [];
    for (const row of states || []) {
      if (!row || !row.postId) continue;
      const fid = resolveBookmarkFolderId(row, folderIds, defaultFolderId);
      const bucket = byFolder.get(fid);
      if (bucket) bucket.push(row.postId);
      postIds.push(row.postId);
    }

    // Batch-fetch posts to exclude deleted/blocked posts and grab cover thumbnails
    const visibleById = new Map();
    for (let start = 0; start < postIds.length; start += 20) {
      const batch = postIds.slice(start, start + 20);
      const { data: rows } = await posts.where({
        _id: db.command.in(batch),
        scope, ...(schoolId ? { schoolId } : {}),
        status: 'published',
      }).limit(20).get();
      const visible = await excludeBlockedPosts(rows || [], latest);
      const items = schoolId ? await present(visible, latest) : visible;
      for (const row of items) visibleById.set(row._id, row);
    }

    // Order: put default folder first so the first card is always the default folder
    const ordered = [
      ...folders.filter(f => f.id === defaultFolderId),
      ...folders.filter(f => f.id !== defaultFolderId),
    ];

    const list = ordered.map(folder => {
      const ids = byFolder.get(folder.id) || [];
      const validPosts = ids.map(id => visibleById.get(id)).filter(Boolean);
      const covers = [];
      let previewText = '';
      for (const post of validPosts) {
        if (!previewText) {
          const text = (post.title || post.content || '').trim().replace(/\s+/g, ' ');
          if (text) previewText = Array.from(text).slice(0, 48).join('');
        }
        const firstMedia = Array.isArray(post.media) && post.media[0];
        const cover = firstMedia
          ? (firstMedia.type === 'video' ? firstMedia.poster || '' : firstMedia.fileID || '')
          : (Array.isArray(post.images) && post.images[0]) || '';
        if (cover && covers.length < 4) covers.push(cover);
      }
      return {
        id: folder.id,
        name: folder.name,
        isDefault: folder.id === defaultFolderId,
        count: validPosts.length,
        covers,
        previewText,
      };
    });

    return {
      folders: list,
      defaultFolderId,
      maxFolders: MAX_FOLDERS,
    };
  }

  return async function handle(action, event, user) {
    active(user);
    const campus = campusFolderActions.has(action);
    const schoolId = user.schoolId;
    if (campus) action = campusFolderActions.get(action);

    function campusGroups(latest) {
      if (latest.role !== 'student' || latest.certificationStatus !== 'approved' ||
          typeof latest.schoolId !== 'string' || !latest.schoolId.trim()) {
        fail('CAMPUS_SCHOOL_REQUIRED', '完成学校认证后，即可加入校园圈');
      }
      if (latest.schoolId !== schoolId || event.schoolId !== schoolId) {
        fail('CAMPUS_SCHOOL_CHANGED', '学校认证已变更，请重新进入校园圈');
      }
      return Array.isArray(latest.campusBookmarkGroups) ? latest.campusBookmarkGroups : [];
    }
    function readFolders(latest) {
      active(latest);
      if (!campus) return normalizeUserFolders(latest);
      const group = campusGroups(latest).find(item => item?.schoolId === schoolId);
      return normalizeUserFolders(group, 'campus-default');
    }
    function folderPatch(latest, folders, defaultFolderId) {
      const data = { bookmarkFolders: folders, defaultBookmarkFolderId: defaultFolderId };
      return campus ? { campusBookmarkGroups: [
        ...campusGroups(latest).filter(item => item?.schoolId !== schoolId),
        { schoolId, ...data },
      ] } : data;
    }
    async function loadFolders() {
      return campus ? buildFolderList(user, 'campus', readFolders, schoolId) : buildFolderList(user, 'square');
    }

    if (action === 'listBookmarkFolders') {
      if (campus) {
        const latest = (await users.doc(user._id).get()).data;
        active(latest);
        if (!campusGroups(latest).some(item => item?.schoolId === schoolId)) {
          await db.runTransaction(async tx => {
            const ref = tx.collection('users').doc(user._id);
            const current = (await ref.get()).data;
            const { folders, defaultFolderId } = readFolders(current);
            if (campusGroups(current).some(item => item?.schoolId === schoolId)) return;
            await ref.update({ data: folderPatch(current, folders, defaultFolderId) });
          });
        }
      }
      return loadFolders();
    }
    if (action === 'listCampusBookmarkedPosts') {
      const latest = (await users.doc(user._id).get()).data;
      const { folders, defaultFolderId } = readFolders(latest);
      const folder = folders.find(folder => folder.id === event.folderId);
      if (event.folderId && !folder) fail('FOLDER_NOT_FOUND', '收藏夹不存在');
      const cursor = event.cursor ?? '';
      if (typeof cursor !== 'string' || cursor && !/^\d{16}_p_[a-f0-9]{40}$/.test(cursor)) fail('INVALID_FOLDER', '收藏夹分页参数不正确');
      const { data: states } = await reactions.where({ userId: user._id, kind: 'campus-bookmark', schoolId, active: true,
        ...(cursor ? { bookmarkSortKey: db.command.lt(cursor) } : {}) }).orderBy('bookmarkSortKey', 'desc').limit(21).get();
      const page = states.slice(0, 20), folderIds = new Set(folders.map(row => row.id));
      const ids = page.filter(row => !folder || resolveBookmarkFolderId(row, folderIds, defaultFolderId) === folder.id).map(row => row.postId);
      const rows = ids.length ? (await posts.where({ _id: db.command.in(ids), scope: 'campus', schoolId, status: 'published' }).limit(20).get()).data : [];
      const byId = new Map((await excludeBlockedPosts(rows, latest)).map(row => [row._id, row]));
      const items = await present(ids.map(id => byId.get(id)).filter(Boolean), latest, true);
      return { ...(folder ? { folderName: folder.name } : {}), items: items.filter(row => row.bookmarked), hasMore: states.length > 20,
        nextCursor: states.length > 20 ? page[page.length - 1].bookmarkSortKey : '' };
    }

    if (action === 'createBookmarkFolder') {
      const name = validateFolderName(event && event.name);
      const newId = 'bf_' + crypto.randomBytes(8).toString('hex');
      await db.runTransaction(async tx => {
        const ref = tx.collection('users').doc(user._id);
        const latest = (await ref.get()).data;
        const { folders, defaultFolderId } = readFolders(latest);
        if (folders.length >= MAX_FOLDERS) {
          fail('FOLDER_LIMIT', `最多只能创建 ${MAX_FOLDERS} 个收藏夹`);
        }
        const nextFolders = [...folders, { id: newId, name, createdAt: Date.now() }];
        await ref.update({
          data: {
            ...folderPatch(latest, nextFolders, defaultFolderId),
            updatedAt: db.serverDate(),
          },
        });
      });
      const result = await loadFolders();
      return { ...result, createdId: newId };
    }

    if (action === 'renameBookmarkFolder') {
      const folderId = typeof (event && event.folderId) === 'string' ? event.folderId : '';
      const name = validateFolderName(event && event.name);
      if (!folderId) fail('INVALID_FOLDER', '收藏夹参数不正确');
      await db.runTransaction(async tx => {
        const ref = tx.collection('users').doc(user._id);
        const latest = (await ref.get()).data;
        const { folders, defaultFolderId } = readFolders(latest);
        const idx = folders.findIndex(f => f.id === folderId);
        if (idx < 0) fail('FOLDER_NOT_FOUND', '收藏夹不存在');
        const nextFolders = folders.map(f => (f.id === folderId ? { ...f, name } : f));
        await ref.update({
          data: {
            ...folderPatch(latest, nextFolders, defaultFolderId),
            updatedAt: db.serverDate(),
          },
        });
      });
      return loadFolders();
    }

    if (action === 'setDefaultBookmarkFolder') {
      const folderId = typeof (event && event.folderId) === 'string' ? event.folderId : '';
      if (!folderId) fail('INVALID_FOLDER', '收藏夹参数不正确');
      await db.runTransaction(async tx => {
        const ref = tx.collection('users').doc(user._id);
        const latest = (await ref.get()).data;
        const { folders } = readFolders(latest);
        if (!folders.some(f => f.id === folderId)) fail('FOLDER_NOT_FOUND', '收藏夹不存在');
        await ref.update({
          data: {
            ...folderPatch(latest, folders, folderId),
            updatedAt: db.serverDate(),
          },
        });
      });
      return loadFolders();
    }

    if (action === 'deleteBookmarkFolder') {
      const folderId = typeof (event && event.folderId) === 'string' ? event.folderId : '';
      if (!folderId) fail('INVALID_FOLDER', '收藏夹参数不正确');
      let fallbackDefaultId = '';
      await db.runTransaction(async tx => {
        const ref = tx.collection('users').doc(user._id);
        const latest = (await ref.get()).data;
        const { folders, defaultFolderId } = readFolders(latest);
        if (!folders.some(f => f.id === folderId)) fail('FOLDER_NOT_FOUND', '收藏夹不存在');
        if (folders.length <= 1) fail('FOLDER_LAST', '至少保留一个收藏夹');
        const remaining = folders.filter(f => f.id !== folderId);
        fallbackDefaultId = defaultFolderId === folderId ? remaining[0].id : defaultFolderId;
        await ref.update({
          data: {
            ...folderPatch(latest, remaining, fallbackDefaultId),
            updatedAt: db.serverDate(),
          },
        });
      });
      // Reassign any bookmarks in the deleted folder to the remaining default folder so no saved posts are lost
      if (fallbackDefaultId) {
        await reactions.where({
          userId: user._id,
          kind: campus ? 'campus-bookmark' : 'bookmark', ...(campus ? { schoolId } : {}),
          folderId,
        }).update({
          data: { folderId: fallbackDefaultId },
        }).catch(() => {});
      }
      return loadFolders();
    }

    fail('INVALID_ACTION', '不支持此操作');
  };
}

module.exports = {
  FOLDER_ACTIONS,
  FOLDER_CODES,
  normalizeUserFolders,
  resolveDefaultFolderId,
  resolveBookmarkFolderId,
  createBookmarkFolders,
};
