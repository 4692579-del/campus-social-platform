const crypto = require('crypto');
const { categories, schoolOf, sameScope, requireSchool, presentCampusMedia, reactionKind, assetPath, cloudPath, scopeFilter, profilePin, profilePinPatch } = require('./campus');
const campusBusiness = require('./campus-business');
const { VIDEO_ERRORS } = require('./square-videos');
const { ownedUpload, IMAGE_NAME, VIDEO_NAME } = require('./square-uploads');
const followsModule = require('./square-follows');
const searchModule = require('./square-search');
const { BOT_ID, BOT, createSquareAI } = require('./square-ai');
const { XIAOCUI_ACCOUNT_ID, isXiaocui, profileAppearance } = require('./xiaocui-profile');
const { messageFor: aiMessageFor } = require('./ai-errors');
const { createSquarePolisher, POLISH_CODES } = require('./square-polish');
const { checkUnavailableMessage } = require('./wechat-content-check');
const { createReplyHistory } = require('./square-history');
const { createQuoteReader } = require('./square-quotes');
const { createAccountIdService } = require('./account-id');
const { commentsDisabled, requireOpenComments } = require('./square-comment-policy');
const { sanitizeEquippedMedals } = require('./medals');
const {
  FOLDER_ACTIONS,
  FOLDER_CODES,
  normalizeUserFolders,
  resolveDefaultFolderId,
  resolveBookmarkFolderId,
  createBookmarkFolders,
} = require('./bookmark-folders');
const { STORY_ACTIONS, STORY_CODES, createStories } = require('./stories');
const { joinDateFields } = require('./profile-join-date');
const { profileInterests } = require('./profile-interests');
const { isNewsId, newsView } = require('./news-adapter');
const { NEWS_CODES } = require('./world-news');
const { translateNews, CODES: TRANSLATION_CODES } = require('./news-translation');
const { POLL_ACTIONS, POLL_CODES, validatePollInput, pollCheckText, buildPollDocument, samePollInput, presentPoll, createPollService } = require('./square-poll');

const NEWS_ACTIONS = new Set(['getSquarePost', 'setSquareReaction', 'listSquareReplies', 'listSquareReplyChildren',
  'setSquareCommentState', 'publishSquareReply', 'deleteSquareReply', 'reportSquareReply', 'reportSquarePost', 'getSquareReplyContext', 'translateNews']);
const tableFor = (id, table) => isNewsId(id) ? table.replace(/^square_/, 'news_').replace('news_posts', 'news_articles') : table;

const SQUARE_ACTIONS = ['getSquareOwnStats', 'listSquarePosts', 'listSquareAlbum', 'getSquarePost', 'publishSquarePost', 'setSquareReaction', 'listSquareReplies', 'listSquareReplyChildren', 'setSquareCommentState', 'publishSquareReply', 'processSquareAIReply', 'deleteSquarePost', 'reportSquarePost', 'deleteSquareReply', 'reportSquareReply', 'optimizeSquareContent'];
const REPORT_REASONS = ['spam', 'illegal', 'sexual', 'abuse', 'other'];
SQUARE_ACTIONS.push('listSquareOwnReplies', 'getSquareReplyContext', 'getSquarePublication', 'prepareSquareVideo', 'getSquareVideoPreparation');
SQUARE_ACTIONS.push('listSquareLikedPosts', 'listSquareBookmarkedPosts', 'editSquarePost');
const DECLARATIONS = ['none', 'ai', 'opinion', 'repost', 'fiction', 'marketing'];
const MAX_POST_MEDIA = 9;
const MAX_POST_VIDEOS = 3;
const SQUARE_CODES = ['INVALID_POST', 'POST_NOT_FOUND', 'CONTENT_REJECTED', 'CONTENT_CHECK_UNAVAILABLE', 'REQUEST_CONFLICT', 'INVALID_IMAGES', 'IMAGE_UPLOAD_UNAVAILABLE', ...POLISH_CODES];
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
SQUARE_CODES.push('QUOTE_UNAVAILABLE', 'REPOST_UNAVAILABLE');
SQUARE_CODES.push('INVALID_MEDIA', 'VIDEO_UPLOAD_UNAVAILABLE', ...Object.keys(VIDEO_ERRORS));
SQUARE_ACTIONS.push('setSquareProfilePin', 'listCampusPosts', 'publishCampusPost', 'listCampusLikedPosts', 'getCampusMedia', 'setCampusBusinessStatus');
SQUARE_CODES.push('CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED', 'INVALID_CAMPUS_STATUS');
SQUARE_ACTIONS.push('getSquarePublicProfile', 'getSquarePublicAccountInfo', 'reportSquareUser');
SQUARE_ACTIONS.push('listNewsPosts', 'translateNews', 'listSquareVideos', ...FOLDER_ACTIONS, ...STORY_ACTIONS);
SQUARE_CODES.push(...NEWS_CODES, ...TRANSLATION_CODES, ...FOLDER_CODES, ...STORY_CODES);
SQUARE_ACTIONS.push(searchModule.ACTION, ...followsModule.ACTIONS, ...POLL_ACTIONS);
SQUARE_CODES.push(...searchModule.CODES);
SQUARE_CODES.push(...followsModule.CODES);
SQUARE_CODES.push(...POLL_CODES);
SQUARE_CODES.push('PIN_EXISTS', 'PIN_CHANGED', 'PROFILE_NOT_FOUND', 'COMMENTS_DISABLED', 'NEWS_LIKES_DISABLED');
function fail(code, message) { throw Object.assign(new Error(message), { code }); }
function active(user) {
  if (!user) fail('NOT_REGISTERED', '请先登录');
  if (user.status !== 'active') fail('ACCOUNT_DISABLED', '当前账号暂不可使用');
  if (!['user', 'student', 'admin'].includes(user.role)) fail('INVALID_ROLE', '账号身份异常');
}
function text(value, max) {
  const content = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
  if (!content || Array.from(content).length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(content)) fail('INVALID_POST', `请输入 1—${max} 个字的内容`);
  return content;
}
function requestId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(value)) fail('INVALID_POST', '提交标识无效，请重新打开发布页');
  return value;
}
function squarePostId(userId, token, schoolId = '') { return `p_${hash(`${userId}:${schoolId ? 'campus:' + schoolId : 'square'}:${token}`).slice(0, 40)}`; }
function postId(value) {
  if (!/^p_[a-f0-9]{40}$/.test(typeof value === 'string' ? value : '') && !isNewsId(value)) fail('POST_NOT_FOUND', '动态不存在或已不可见');
  return value;
}
function commentId(value) {
  if (typeof value !== 'string' || !/^[rc]_[a-f0-9]{40}$/.test(value)) fail('INVALID_POST', '评论不存在或已不可见');
  return value;
}
const commentTable = id => id.startsWith('c_') ? 'square_reply_children' : 'square_replies';
function author(user) {
  return user && user.status === 'active' ? { ...profileAppearance(user), accountId: user.accountId || '',
    verified: user.role === 'student' && user.certificationStatus === 'approved' && Boolean(user.schoolId),
    ...(user.officialVerified === true ? { officialVerified: true } : {}),
    ...(commentsDisabled(user) ? { commentsDisabled: true } : {}) }
    : { nickname: '账号暂不可用', avatarFileID: '', accountId: '', verified: false };
}
function visible(post, id, viewer) {
  const news = isNewsId(id);
  if (!post || !sameScope(post, news ? 'news' : post.scope === 'campus' ? 'campus' : 'square', schoolOf(viewer)) || post.status !== 'published' || (news && post.contentType !== 'news')) fail('POST_NOT_FOUND', '动态不存在或已不可见');
  return post;
}
function imageFiles(value, user, identity, maximum = 9) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maximum || new Set(value).size !== value.length) fail('INVALID_IMAGES', `一次最多发送 ${maximum} 张不同的图片`);
  if (value.some(file => !ownedUpload(file, user._id, identity.env, IMAGE_NAME))) {
    fail('INVALID_IMAGES', '请上传当前账号的图片，不能使用外链或其他账号的图片');
  }
  return value;
}

function checkPostMediaLimits(items) {
  if (items.length > MAX_POST_MEDIA) fail('INVALID_MEDIA', `图片和视频合计最多 ${MAX_POST_MEDIA} 个`);
  if (items.filter(item => item?.type === 'video').length > MAX_POST_VIDEOS) fail('INVALID_MEDIA', `最多发布 ${MAX_POST_VIDEOS} 条视频`);
}

function postMedia(value, user, identity) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length) fail('INVALID_MEDIA', '动态媒体参数不正确');
  checkPostMediaLimits(value);
  const files = new Set();
  return value.map(item => {
    if (!item || !['image', 'video'].includes(item.type) || Object.keys(item).some(key => !['type', 'fileID', 'poster'].includes(key))) fail('INVALID_MEDIA', '媒体参数不正确');
    const { fileID, type, poster } = item;
    if (typeof fileID !== 'string' || files.has(fileID)) fail('INVALID_MEDIA', '请选择不同的媒体文件');
    files.add(fileID);
    if (type === 'image') {
      if (poster !== undefined) fail('INVALID_MEDIA', '图片参数不正确');
      imageFiles([fileID], user, identity, 3);
      return { type, fileID };
    }
    if (!ownedUpload(fileID, user._id, identity.env, VIDEO_NAME)) fail('INVALID_MEDIA', '请上传当前账号的视频');
    if (poster !== undefined) {
      imageFiles([poster], user, identity, 3);
      return { type, fileID, poster };
    }
    return { type, fileID };
  });
}

function createSquareService(db, options = {}) {
  const posts = db.collection('square_posts'), reactions = db.collection('square_interactions');
  const profileReads = new Map();
  const ai = createSquareAI(db, options);
  const accounts = createAccountIdService(db, options);
  async function writeReport(user, reason, table, id, snapshot) {
    const result = await db.runTransaction(async transaction => {
      const actor = (await transaction.collection('users').doc(user._id).get()).data;
      active(actor);
      const data = await snapshot(transaction, actor);
      const ref = transaction.collection(table).doc(id);
      if ((await ref.get()).data) return true;
      await ref.set({ data: { ...data, reporterId: user._id, reason, status: 'pending', createdAt: db.serverDate() } });
      return false;
    });
    return { alreadyReported: result.result ?? result };
  }
  async function profileOwner(accountId, viewer) {
    active(viewer);
    const found = await accounts.find(accountId);
    if (!found) fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    const owner = (await db.collection('users').doc(found._id).get()).data;
    if (!owner || owner.status !== 'active' || owner.accountId !== accountId || !['user', 'student', 'admin'].includes(owner.role)) fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    return owner;
  }
  async function recheckProfile(owner, source = db) {
    const current = (await source.collection('users').doc(owner._id).get()).data;
    if (!current || current.accountId !== owner.accountId || current.status !== 'active' || !['user', 'student', 'admin'].includes(current.role)) fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    return current;
  }
  async function profilesFor(ids) {
    if (ids.includes(BOT_ID) && !profileReads.has(BOT_ID)) {
      profileReads.set(BOT_ID, accounts.find(XIAOCUI_ACCOUNT_ID).then(owner => owner ? { ...BOT, accountId: owner.accountId } : BOT));
    }
    const missing = [...new Set(ids)].filter(id => !profileReads.has(id));
    for (let start = 0; start < missing.length; start += 20) {
      const batch = missing.slice(start, start + 20);
      const reading = db.collection('users').where({ _id: db.command.in(batch) }).limit(20).get()
        .then(result => new Map(result.data.map(row => [row._id, row])));
      for (const id of batch) profileReads.set(id, reading.then(rows => author(rows.get(id))));
    }
    return new Map(await Promise.all(ids.map(async id => [id, await profileReads.get(id)])));
  }
  async function blockedAccounts(viewer, ids) {
    if (!viewer || !ids.length) return new Set();
    const edges = await followsModule.readEdges(db, viewer, [...new Set(ids.filter(Boolean))]);
    return new Set([...edges].filter(([, edge]) => edge.blocked === true).map(([id]) => id));
  }
  async function excludeBlockedPosts(rows, viewer) {
    if (!viewer || !rows.length) return rows;
    const authors = await profilesFor([...new Set(rows.map(row => row.authorId))]);
    const blocked = await blockedAccounts(viewer, [...authors.values()].map(profile => profile.accountId));
    return rows.filter(row => !blocked.has(authors.get(row.authorId)?.accountId));
  }
  async function requireVisibleProfile(viewer, accountId) {
    if ((await blockedAccounts(viewer, [accountId])).has(accountId)) fail('USER_BLOCKED', '对方已被你拉黑');
  }
  async function postAuthorBlocked(row, viewer, source) {
    if (row.authorId === viewer._id || !['square', 'campus'].includes(row.scope)) return false;
    const target = (await source.collection('users').doc(row.authorId).get()).data;
    if (!target?.accountId) return false;
    const edge = (await source.collection('user_follows').doc(followsModule.edgeId(viewer._id, target.accountId)).get()).data;
    return edge?.blocked === true;
  }
  const postRef = (source, id) => source.collection(tableFor(id, 'square_posts')).doc(id);
  async function getPost(id, viewer) {
    const row = visible((await postRef(db, postId(id)).get()).data, id, viewer);
    if (!isNewsId(id) && !(await excludeBlockedPosts([row], viewer)).length) fail('USER_BLOCKED', '对方已被你拉黑');
    return row;
  }
  async function getComment(id, parentId, source = db) {
    commentId(id);
    const row = (await source.collection(tableFor(parentId, commentTable(id))).doc(id).get()).data;
    if (!row || row.postId !== parentId || row.status !== 'published' || (isNewsId(parentId) && row.scope !== 'news')) fail('POST_NOT_FOUND', '评论不存在或已不可见');
    return row;
  }
  async function presentComments(rows, viewer, knownStates) {
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap(row => [row.authorId, row.replyToAuthorId].filter(Boolean)))];
    // 使用主键批量读取本人状态，避免为仅个人可见的状态额外配置复合索引。
    const [profiles, states] = await Promise.all([profilesFor(ids), knownStates ? Promise.resolve(knownStates) : viewer ? db.collection(tableFor(rows[0].postId, 'square_comment_states')).where({
      _id: db.command.in(rows.map(row => hash(`comment:${viewer._id}:${row._id}`))) }).limit(20).get().then(result => result.data) : Promise.resolve([])]);
    const items = rows.map(row => {
      const state = states.find(value => value.replyId === row._id);
      return { _id: row._id, content: row.content, images: row.images || [], author: profiles.get(row.authorId), createdAt: row.createdAt, sortKey: row.sortKey || '',
        rootId: row.rootId || '', replyToId: row.replyToId || '', replyToName: row.replyToAuthorId ? profiles.get(row.replyToAuthorId).nickname : '',
        ancestorIds: row.ancestorIds || [], replyCount: row.replyCount || 0, likeCount: row.likeCount || 0,
        isOwn: Boolean(viewer && viewer._id === row.authorId), liked: Boolean(state && state.liked), folded: Boolean(state && state.folded),
        aiStatus: row.askAI === true || row.aiStatus === 'done' ? row.aiStatus || '' : '', aiCanManage: Boolean(row.askAI === true && row.aiStatus && viewer && viewer._id === row.authorId),
        aiMessage: row.aiErrorCode && viewer && viewer._id === row.authorId ? aiMessageFor(row.aiErrorCode) : '',
        aiCanRetry: Boolean(row.askAI === true && row.aiStatus === 'failed' && viewer && viewer._id === row.authorId && (row.aiAttempts || 0) < 2) };
    });
    if (rows[0].scope !== 'campus') return items;
    const result = await presentCampusMedia(items, options.getPrivateMediaUrls);
    requireSchool((await db.collection('users').doc(viewer._id).get()).data, rows[0].schoolId);
    return result;
  }
  async function checked(content, identity) {
    if (!options.checkText) fail('CONTENT_CHECK_UNAVAILABLE', '文字校验服务暂不可用，请稍后重试');
    let permitted;
    try { permitted = await options.checkText(content, identity.openid); }
    catch (error) { fail('CONTENT_CHECK_UNAVAILABLE', checkUnavailableMessage(error)); }
    if (!permitted) fail('CONTENT_REJECTED', '这段内容暂时无法发布，请修改后重试');
  }
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  let polls;
  const quoteViews = createQuoteReader(db, profilesFor, DECLARATIONS, excludeBlockedPosts, {
    readPollVotes: (ids, viewerId) => polls.readViewerVotes(ids, viewerId),
    now: clock,
  });
  async function presentNews(rows, viewer, detail = false) {
    if (!rows.length) return [];
    const states = viewer ? (await db.collection('news_interactions').where({ userId: viewer._id,
      postId: db.command.in(rows.map(row => row._id)), active: true }).limit(40).get()).data : [];
    return rows.map(row => ({ ...newsView(row, detail), liked: states.some(state => state.postId === row._id && state.kind === 'like'),
      bookmarked: states.some(state => state.postId === row._id && state.kind === 'bookmark') }));
  }
  async function present(rows, viewer, preview = false, visibilityViewer = viewer) {
    if (!rows.length) return [];
    if (isNewsId(rows[0]._id)) return presentNews(rows, viewer);
    const schoolId = rows[0].scope === 'campus' ? requireSchool(visibilityViewer, rows[0].schoolId) : '';
    const like = reactionKind('like', schoolId), bookmark = reactionKind('bookmark', schoolId);
    const authorIds = [...new Set(rows.map(row => row.authorId))];
    const pollIds = schoolId ? [] : rows.filter(row => !row.repostPostId && row.poll).map(row => row._id);
    const [authors, quotes, states, quoted, pollVotes] = await Promise.all([profilesFor(authorIds), quoteViews(rows, visibilityViewer, schoolId), viewer ? reactions.where({ userId: viewer._id, postId: db.command.in(rows.map(row => row._id)), active: true }).limit(60).get().then(result => result.data) : Promise.resolve([]),
      viewer ? posts.aggregate().match({ ...(schoolId ? { scope: 'campus', schoolId } : { scope: 'square' }), status: 'published', authorId: viewer._id,
        quotePostId: db.command.in(rows.map(row => row._id)) }).group({ _id: '$quotePostId' }).end().then(result => new Set(result.list.map(row => row._id))) : Promise.resolve(new Set()),
      viewer && pollIds.length ? polls.readViewerVotes(pollIds, viewer._id) : Promise.resolve(new Map())]);
    const currentNow = clock();
    const bookmarks = new Map(states.filter(state => state.kind === bookmark).map(state => [state.postId, state.bookmarkSortKey || '']));
    const items = rows.map(row => {
      const source = row.repostPostId ? quotes.get(row._id) : row;
      const content = source?.content || '';
      const business = schoolId && campusBusiness.presentation(row);
      const poll = !schoolId && source?.poll
        ? (row.repostPostId ? source.poll : presentPoll(source.poll, { viewerId: viewer?._id, authorId: row.authorId, viewerVote: pollVotes.get(row._id) ?? -1, now: currentNow }))
        : null;
      return { _id: row._id, ...(schoolId ? { scope: 'campus', campusSection: row.campusSection } : {}),
        ...(business ? { campusBusiness: business } : {}),
        ...(poll ? { poll } : {}),
        ...(schoolId && viewer?._id === row.authorId && campusBusiness.needsSetup(row) ? { campusBusinessSetupRequired: true } : {}),
        ...(schoolId && viewer?._id === row.authorId && !row.repostPostId ? { editableImages: row.images || [], editableMedia: row.media || [] } : {}),
        content: preview ? Array.from(content).slice(0, 280).join('') : content,
        ...(preview ? { fullContent: content } : {}), images: source?.images || [], ...(source?.media?.length ? { media: source.media } : {}),
        declaration: row.repostPostId ? 'repost' : DECLARATIONS.includes(row.declaration) ? row.declaration : 'none',
        truncated: preview && Array.from(content).length > 280, author: authors.get(row.authorId), createdAt: row.createdAt,
        ...(row.editedAt ? { editedAt: row.editedAt } : {}),
        ...(row.quotePostId ? { quotePostId: row.quotePostId, quote: quotes.get(row._id) } : {}), quoteCount: Math.max(0, row.quoteCount || 0), quoteVersion: row.quoteVersion || 0,
        ...(row.repostPostId ? { repostPostId: row.repostPostId, repostUnavailable: !source || Boolean(source.unavailable || source.collapsed),
          ...(source?.author?.accountId ? { repostAuthorAccountId: source.author.accountId } : {}), ...(source?.quote ? { quote: source.quote } : {}) } : {}),
        likeCount: row.likeCount || 0, bookmarkCount: Math.max(bookmarks.has(row._id) ? 1 : 0, row.bookmarkCount || 0), replyCount: row.replyCount || 0, repostCount: 0,
        isOwn: Boolean(viewer && viewer._id === row.authorId),
        liked: states.some(state => state.postId === row._id && state.kind === like),
        bookmarked: bookmarks.has(row._id), bookmarkSortKey: bookmarks.get(row._id) || '',
        quoted: quoted.has(row._id), reposted: false };
    });
    if (!schoolId) return items;
    const result = await presentCampusMedia(items, options.getPrivateMediaUrls);
    requireSchool((await db.collection('users').doc(visibilityViewer._id).get()).data, schoolId);
    return result;
  }
  function pagination(event) {
    const offset = event.offset === undefined ? 0 : event.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000) fail('INVALID_POST', '分页参数不正确');
    return offset;
  }
  async function optionalPost(id, viewer, schoolId = '') {
    if (!id) return null;
    const row = (await posts.doc(id).get()).data;
    return sameScope(row, schoolId ? 'campus' : 'square', schoolId) && row.status === 'published' && (await excludeBlockedPosts([row], viewer)).length ? (await present([row], viewer))[0] : null;
  }
  const search = searchModule.createSearch(db, { active, fail, profileOwner, recheckProfile, present, blockedAccounts, excludeBlockedPosts });
  const follows = followsModule.createFollows(db, { active, fail, profileOwner, recheckProfile, present });
  const history = createReplyHistory(db, { active, fail, postId, commentId, getPost, getComment, presentComments, profilesFor, excludeBlockedPosts });
  const bookmarkFolders = createBookmarkFolders(db, { active, excludeBlockedPosts, present });
  polls = createPollService(db, { active, postId, postAuthorBlocked, present, profilesFor, excludeBlockedPosts, now: clock });
  const videoReceipt = (id, index, fileID, source = posts) => source.doc('v_' + hash(JSON.stringify([id, index, fileID])).slice(0, 40));
  const stories = createStories(db, {
    active,
    author,
    profilesFor,
    excludeBlockedPosts,
    readFollowEdges: (viewer, accountIds) => followsModule.readEdges(db, viewer, accountIds),
    imageFiles,
    checkText: (content, _user, identity) => checked(content, identity),
    postMedia, videoReceipt,
    publishImages: async (sources, userId, storyId, identity) => {
      if (!options.processSquareImages) return sources;
      return options.processSquareImages(sources, { userId, postId: storyId, identity });
    },
  });
  return async function square(action, event, user, identity) {
    // 仅复用本次可信身份查询的资料，不跨请求缓存认证或账号状态。
    if (user) profileReads.set(user._id, Promise.resolve(author(user)));
    const targetId = ['publishSquareReply', 'editSquarePost'].includes(action) ? event.post?.postId : event.postId;
    const scopedPost = (row, id, actor) => {
      if ((row?.scope === 'campus') !== (event.campus === true)) fail('POST_NOT_FOUND', '动态不存在或已不可见');
      if (event.campus === true) requireSchool(actor, event.schoolId);
      return visible(row, id, actor);
    };
    const readPost = async (id, actor = user) => scopedPost(await getPost(id, actor), id, actor);
    const schoolForProfile = () => event.scope === 'campus' ? requireSchool(user, event.schoolId) : '';
    const confirmSchool = async schoolId => {
      if (schoolId) requireSchool((await db.collection('users').doc(user._id).get()).data, schoolId);
    };
    const newsTarget = isNewsId(targetId);
    if (newsTarget && !NEWS_ACTIONS.has(action)) fail('INVALID_POST', '该操作不适用于全球新闻');
    if (action === 'translateNews') {
      if (!newsTarget || typeof event.version !== 'string' || !/^[a-f0-9]{40}$/.test(event.version)) fail('INVALID_POST', '新闻翻译参数不正确');
      return { translation: await translateNews(db, options, active, targetId, event.version, user, identity) };
    }
    if (action === 'listNewsPosts') {
      if (!options.news) fail('NEWS_KEY_MISSING', '全球新闻尚未配置，请联系管理员');
      const page = await options.news.list(event);
      return { items: await presentNews(page.rows, event.personalize === true ? user : null), nextOffset: page.nextOffset,
        anchor: page.anchor, hasMore: page.hasMore, fetchedAt: page.fetchedAt, stale: Boolean(page.stale), warning: page.warning || '' };
    }
    if (action === searchModule.ACTION) return search(event, user);
    if (followsModule.ACTIONS.includes(action)) return follows(action, event, user);
    if (action === 'voteSquarePoll') return polls.vote(event, user);
    if (action === 'listSquarePollNotifications') return polls.listNotifications(user);
    if (action === 'markSquarePollNotificationsRead') return polls.markNotificationsRead(event, user);
    if (action === 'getSquarePublicAccountInfo') {
      const owner = await recheckProfile(await profileOwner(event.accountId, user));
      const verified = author(owner).verified;
      const tracked = Number.isSafeInteger(owner.nicknameChangeCount) && owner.nicknameChangeCount >= 0 && Boolean(owner.nicknameTrackingStartedAt) && typeof owner.nicknameHistoryComplete === 'boolean';
      // 关于此账号单独列出公开字段，不复用本人的资料响应，也不替他人初始化历史。
      return { accountInfo: { user: { accountId: owner.accountId, ...profileAppearance(owner),
        ...joinDateFields(owner), isVerified: verified, schoolName: verified ? owner.schoolName || '' : '',
        ...(owner.officialVerified === true ? { officialVerified: true } : {}) },
        nicknameHistory: { changeCount: tracked ? owner.nicknameChangeCount : null, lastChangedAt: tracked ? owner.nicknameLastChangedAt || null : null,
          trackingStartedAt: tracked ? owner.nicknameTrackingStartedAt : null, historyComplete: tracked ? owner.nicknameHistoryComplete : false } } };
    }
    if (action === 'getSquarePublicProfile') {
      let owner = await profileOwner(event.accountId, user);
      const schoolId = schoolForProfile();
      const filter = { ...scopeFilter(schoolId), status: 'published', authorId: owner._id };
      const [count, likes] = await Promise.all([posts.where(filter).count(), posts.aggregate().match(filter).group({ _id: null, receivedLikes: db.command.aggregate.sum('$likeCount') }).end()]);
      owner = await recheckProfile(owner);
      const blocked = (await blockedAccounts(user, [owner.accountId])).has(owner.accountId);
      await confirmSchool(schoolId);
      return { ...(schoolId ? { scope: 'campus' } : {}), profile: { accountId: owner.accountId, ...profileAppearance(owner), coverFileID: owner.coverFileID || '',
        bio: owner.bio || '', ...profileInterests(owner), ...joinDateFields(owner), isVerified: author(owner).verified,
        ...(owner.officialVerified === true ? { officialVerified: true } : {}),
        equippedMedals: sanitizeEquippedMedals(owner.equippedMedals),
        blocked, postCount: count.total, receivedLikes: Math.max(0, likes.list[0] && likes.list[0].receivedLikes || 0) } };
    }
    if (action === 'listSquareOwnReplies' || action === 'getSquareReplyContext') {
      if (action === 'getSquareReplyContext') await readPost(event.postId);
      const owner = action === 'listSquareOwnReplies' && event.profileAccountId !== undefined ? await profileOwner(event.profileAccountId, user) : null;
      if (owner) await requireVisibleProfile(user, owner.accountId);
      const historyOwner = owner || user;
      // Include the bot only on its linked account's history, after checking the real binding.
      const linked = action === 'listSquareOwnReplies' && isXiaocui(historyOwner)
        && (await accounts.find(XIAOCUI_ACCOUNT_ID))?._id === historyOwner._id;
      const schoolId = action === 'listSquareOwnReplies' ? schoolForProfile() : '';
      const result = await history(action, event, user, owner?._id, linked ? BOT_ID : null, schoolId);
      await confirmSchool(schoolId);
      if (owner) { await recheckProfile(owner); await requireVisibleProfile(user, owner.accountId); }
      return result;
    }
    if (action === 'listSquareAlbum') {
      active(user);
      const schoolId = schoolForProfile();
      const owner = event.profileAccountId !== undefined ? await profileOwner(event.profileAccountId, user) : user;
      if (event.profileAccountId !== undefined) await requireVisibleProfile(user, owner.accountId);
      const offset = pagination(event);
      const rows = (await posts.where({ ...scopeFilter(schoolId), status: 'published', authorId: owner._id, hasImages: true })
        .orderBy('sortKey', 'desc').skip(offset).limit(21).get()).data;
      if (event.profileAccountId !== undefined) { await recheckProfile(owner); await requireVisibleProfile(user, owner.accountId); }
      const page = schoolId ? await presentCampusMedia(rows.slice(0, 20), options.getPrivateMediaUrls) : rows.slice(0, 20);
      await confirmSchool(schoolId);
      return { ...(schoolId ? { scope: 'campus' } : {}), ...(event.profileAccountId !== undefined ? { profileAccountId: owner.accountId } : {}), items: page.flatMap(row => (row.images || []).map((fileID, index) => ({
        _id: `${row._id}_${index}`, postId: row._id, fileID, createdAt: row.createdAt, index, ...(schoolId ? { scope: 'campus' } : {}),
      }))), hasMore: rows.length > 20, nextOffset: offset + Math.min(rows.length, 20) };
    }
    if (action === 'listSquareVideos') {
      active(user);
      const schoolId = schoolForProfile();
      const profile = event.profileAccountId !== undefined;
      const owner = profile ? await profileOwner(event.profileAccountId, user) : user;
      if (profile) await requireVisibleProfile(user, owner.accountId);
      const { cursor = '' } = event;
      if (typeof cursor !== 'string' || cursor.length > 100 || /[\u0000-\u0020]/.test(cursor)) fail('INVALID_POST', '视频分页参数不正确');
      const filter = { ...scopeFilter(schoolId), status: 'published', authorId: owner._id, media: db.command.elemMatch({ type: 'video' }),
        ...(cursor ? { sortKey: db.command.lt(cursor) } : {}) };
      const rows = (await posts.where(filter).orderBy('sortKey', 'desc').limit(21).get()).data;
      await recheckProfile(owner);
      if (profile) await requireVisibleProfile(user, owner.accountId);
      const publicMedia = file => typeof file === 'string' && file.startsWith(`cloud://${identity.env}.`) &&
        Boolean(identity.env) && file.slice(file.indexOf('/', 8) + 1).startsWith('square-media/');
      const page = schoolId ? await presentCampusMedia(rows.slice(0, 20), options.getPrivateMediaUrls) : rows.slice(0, 20);
      const allowedMedia = file => schoolId ? typeof file === 'string' && /^https:\/\//.test(file) : publicMedia(file);
      const items = page.flatMap(row => (row.media || []).flatMap((item, index) => {
        if (item?.type !== 'video' || !allowedMedia(item.fileID)) return [];
        const content = typeof row.content === 'string' ? Array.from(row.content.trim()).slice(0, 120).join('') : '';
        return [{ _id: `${row._id}_${index}`, postId: row._id, fileID: item.fileID, content, createdAt: row.createdAt,
          poster: allowedMedia(item.poster) ? item.poster : '', ...(schoolId ? { scope: 'campus' } : {}) }];
      }));
      const nextCursor = rows.length > 20 ? rows[19].sortKey : '';
      await confirmSchool(schoolId);
      return { ...(schoolId ? { scope: 'campus' } : {}), ...(profile ? { profileAccountId: owner.accountId } : {}), items, nextCursor, hasMore: Boolean(nextCursor) };
    }
    if (action === 'listSquarePosts') {
      const offset = pagination(event);
      const mine = event.mine === true;
      const profile = event.profileAccountId !== undefined ? await profileOwner(event.profileAccountId, user) : null;
      if (profile) await requireVisibleProfile(user, profile.accountId);
      if (mine && profile) fail('INVALID_POST', '动态来源参数不正确');
      const postType = event.postType === undefined ? 'all' : event.postType;
      if (!['all', 'posts', 'quotes', 'reposts'].includes(postType) || !mine && !profile && postType !== 'all') fail('INVALID_POST', '动态分类参数不正确');
      if (mine) active(user);
      const schoolId = schoolForProfile();
      if (schoolId && !mine && !profile) fail('INVALID_POST', '校园动态来源参数不正确');
      const base = { ...scopeFilter(schoolId), status: 'published', ...(mine || profile ? { authorId: profile ? profile._id : user._id } : {}) };
      // 普通发布不写 quotePostId；引用归属只看最终保存的关系，来源失效也不改变分类。
      const filter = postType === 'all' ? base : { ...base, quotePostId: db.command.exists(postType === 'quotes'), repostPostId: db.command.exists(postType === 'reposts') };
      const [result, count, allCount] = await Promise.all([
        posts.where(filter).orderBy('sortKey', 'desc').skip(offset).limit(21).get(),
        // 总数是导航展示附加信息，读取失败不阻断原有帖子列表。
        (mine || profile) && !offset ? posts.where(filter).count().catch(() => null) : Promise.resolve(null),
        (mine || profile) && !offset && postType !== 'all' ? posts.where(base).count().catch(() => null) : Promise.resolve(null),
      ]);
      const rows = result.data;
      let items = await excludeBlockedPosts(rows.slice(0, 20), mine || profile ? null : user), pin = {};
      if ((mine || profile) && postType === 'posts') {
        const owner = profile || (await db.collection('users').doc(user._id).get()).data;
        active(owner);
        const { id, version } = profilePin(owner, schoolId);
        const pinned = id ? (await posts.doc(id).get()).data : null;
        const valid = sameScope(pinned, base.scope, schoolId) && pinned.authorId === owner._id && pinned.status === 'published' && !pinned.quotePostId && !pinned.repostPostId;
        const pinnedPostId = valid ? pinned._id : '';
        pin = { pinnedPostId, pinVersion: version };
        // 自然时间分页的游标不含额外置顶行，旧动态置顶也不会跳过或重复普通动态。
        items = items.filter(row => row._id !== pinnedPostId);
        if (valid) items.unshift(pinned);
      }
      const presented = await present(items, mine || profile || event.personalize === true ? user : null, true, user);
      if (profile) { await recheckProfile(profile); await requireVisibleProfile(user, profile.accountId); }
      await confirmSchool(schoolId);
      return { ...pin, ...(schoolId ? { scope: 'campus' } : {}), ...(profile ? { profileAccountId: profile.accountId, postType } : {}), ...(mine ? { mine: true, postType } : {}), ...(count ? { total: count.total } : {}), ...(allCount ? { allTotal: allCount.total } : {}), items: presented, hasMore: rows.length > 20, nextOffset: offset + Math.min(rows.length, 20) };
    }
    if (action === 'getCampusMedia') {
      const schoolId = requireSchool(user, event.schoolId);
      const id = typeof event.path === 'string' && assetPath.exec(event.path)?.[1];
      if (!id) fail('POST_NOT_FOUND', '媒体不存在或已不可见');
      const comment = !id.startsWith('p_');
      const entry = (await db.collection(comment ? commentTable(id) : 'square_posts').doc(id).get()).data;
      const post = comment && entry ? await getPost(entry.postId, user) : entry;
      if (!sameScope(post, 'campus', schoolId) || post.status !== 'published' ||
          !sameScope(entry, 'campus', schoolId) || entry.status !== 'published') fail('POST_NOT_FOUND', '媒体不存在或已不可见');
      if (comment && entry.rootId) await getComment(entry.rootId, post._id);
      if (!comment && !(await excludeBlockedPosts([post], user)).length) fail('POST_NOT_FOUND', '媒体不存在或已不可见');
      const files = [...(entry.images || []), ...(entry.media || []).flatMap(item => [item.fileID, item.poster].filter(Boolean))];
      const file = files.find(fileID => cloudPath(fileID) === event.path);
      if (!file) fail('POST_NOT_FOUND', '媒体不存在或已不可见');
      const [media] = await presentCampusMedia([{ images: [file] }], options.getPrivateMediaUrls);
      requireSchool((await db.collection('users').doc(user._id).get()).data, schoolId);
      if (!media.images[0]) fail('IMAGE_UPLOAD_UNAVAILABLE', '媒体暂时无法查看，请稍后重试');
      return { url: media.images[0] };
    }
    if (action === 'setCampusBusinessStatus') {
      const schoolId = requireSchool(user, event.schoolId), id = postId(event.postId);
      if (event.campus !== true || typeof event.status !== 'string' || !Number.isSafeInteger(event.version) || event.version < 0) fail('INVALID_CAMPUS_STATUS', '状态参数不正确');
      const result = await db.runTransaction(async transaction => {
        const account = (await transaction.collection('users').doc(user._id).get()).data;
        requireSchool(account, schoolId);
        const ref = transaction.collection('square_posts').doc(id);
        const row = (await ref.get()).data;
        if (!sameScope(row, 'campus', schoolId) || row.status !== 'published' || row.authorId !== account._id) fail('POST_NOT_FOUND', '动态不存在或无法管理');
        const patch = campusBusiness.statePatch(row, event.status, event.version);
        if (patch) await ref.update({ data: patch });
        return { ...row, ...patch };
      });
      await confirmSchool(schoolId);
      const saved = result.result ?? result;
      return { postId: saved._id, campusBusiness: campusBusiness.presentation(saved) };
    }
    if (action === 'listCampusPosts') {
      const schoolId = requireSchool(user, event.schoolId);
      const category = event.category ?? '';
      const cursor = event.cursor ?? '';
      if (category !== '' && !categories.has(category) || typeof cursor !== 'string' || cursor && !/^\d{16}_p_[a-f0-9]{40}$/.test(cursor)) fail('INVALID_POST', '校园动态筛选参数不正确');
      const rows = (await posts.where({ scope: 'campus', schoolId, status: 'published',
        ...(category ? { campusSection: category } : {}), ...(cursor ? { sortKey: db.command.lt(cursor) } : {}) })
        .orderBy('sortKey', 'desc').limit(21).get()).data;
      const page = rows.slice(0, 20);
      const items = await present(await excludeBlockedPosts(page, user), user, true);
      return { items, hasMore: rows.length > 20, nextCursor: page.at(-1)?.sortKey || cursor };
    }
    if (action === 'getSquarePost') {
      const article = await readPost(event.postId);
      const row = newsTarget && options.news ? visible(await options.news.enrich(article), targetId) : article;
      const viewer = event.personalize === true || article.scope === 'campus' ? user : null;
      return { post: (await (newsTarget ? presentNews([row], viewer, true) : present([row], viewer, false, user)))[0] };
    }
    if (action === 'listSquareReplies' || action === 'listSquareReplyChildren') {
      const id = postId(event.postId), offset = pagination(event);
      const children = action === 'listSquareReplyChildren';
      const sort = event.sort === undefined ? 'latest' : event.sort;
      if (sort !== 'latest' && (children || sort !== 'hot')) fail('INVALID_POST', '回复排序参数不正确');
      if (children) commentId(event.rootId);
      const post = await readPost(id);
      const campus = post.scope === 'campus';
      const query = db.collection(tableFor(id, children ? 'square_reply_children' : 'square_replies')).where({ postId: id, status: 'published',
        ...(campus ? { scope: 'campus', schoolId: post.schoolId } : {}),
        ...(children ? { rootId: event.rootId } : {}) });
      const ordered = sort === 'hot' ? query.orderBy('likeCount', 'desc') : query;
      const [root, result] = await Promise.all([children ? getComment(event.rootId, id) : Promise.resolve(null),
        ordered.orderBy('sortKey', children || sort === 'hot' ? 'asc' : 'desc').skip(offset).limit(21).get()]);
      if (root && (root.rootId || campus && !sameScope(root, 'campus', post.schoolId))) fail('INVALID_POST', '回复分组不正确');
      const rows = result.data;
      const [items, authors] = await Promise.all([
        presentComments(rows.slice(0, 20), event.personalize === true || post.scope === 'campus' ? user : null),
        children || newsTarget ? null : profilesFor([post.authorId]),
      ]);
      return { items, hasMore: rows.length > 20, nextOffset: offset + items.length,
        ...(sort === 'hot' ? { sort } : {}),
        ...(!children && !newsTarget && event.personalize === true && user && user._id === post.authorId ? { canModerateComments: true } : {}),
        ...(newsTarget || authors?.get(post.authorId)?.commentsDisabled ? { commentsDisabled: true } : {}) };
    }
    active(user);
    if (action === 'listSquareLikedPosts' || action === 'listCampusLikedPosts') {
      const schoolId = action === 'listCampusLikedPosts' ? requireSchool(user, event.schoolId) : '';
      const cursor = event.cursor === undefined ? '' : event.cursor;
      if (typeof cursor !== 'string' || (cursor && !/^[1-9][0-9]{0,5}$/.test(cursor))) fail('INVALID_POST', '分页参数不正确');
      const offset = cursor ? Number(cursor) : 0;
      const pageSize = 20;
      const { data: states } = await reactions.where({ userId: user._id, active: true, kind: reactionKind('like', schoolId), ...(schoolId ? { schoolId } : {}) })
        .orderBy('likedAt', 'desc').orderBy('postId', 'desc').skip(offset).limit(pageSize + 1).get();
      const hasMore = states.length > pageSize;
      // 游标按已读的点赞记录推进，即使本页动态已被删除或不可见。
      const nextCursor = hasMore ? String(offset + pageSize) : '';
      const likedStates = states.slice(0, pageSize);
      const likedAtById = new Map(likedStates.map(row => [row.postId, Number(row.likedAt) || 0]));
      const ids = likedStates.map(row => row.postId);
      if (!ids.length) return { items: [], hasMore, nextCursor };
      const { data: rows } = await posts.where({ _id: db.command.in(ids), ...(schoolId ? { scope: 'campus', schoolId } : { scope: 'square' }), status: 'published' }).limit(pageSize).get();
      const visibleRows = await excludeBlockedPosts(rows, user);
      const byId = new Map(visibleRows.map(row => [row._id, row]));
      const items = (await present(ids.map(id => byId.get(id)).filter(Boolean), user, true))
        .filter(row => row.liked)
        .map(row => ({ ...row, likedAt: likedAtById.get(row._id) || 0 }));
      return { items, hasMore, nextCursor };
    }
    if (FOLDER_ACTIONS.includes(action)) return bookmarkFolders(action, event, user);
    if (STORY_ACTIONS.includes(action)) return stories(action, event, user, identity);
    if (action === 'listSquareBookmarkedPosts') {
      const cursor = event.cursor === undefined ? '' : event.cursor;
      if (typeof cursor !== 'string' || (cursor && !/^\d{16}_p_[a-f0-9]{40}$/.test(cursor))) fail('INVALID_POST', '分页参数不正确');
      const folderId = event.folderId === undefined ? '' : event.folderId;
      if (typeof folderId !== 'string' || folderId.length > 64) fail('INVALID_FOLDER', '收藏夹参数不正确');
      const pageSize = 20;
      let states = [];
      let hasMore = false;
      let nextCursor = '';
      if (folderId) {
        const latestUser = (await db.collection('users').doc(user._id).get()).data;
        active(latestUser);
        const { folders, defaultFolderId } = normalizeUserFolders(latestUser);
        const folderIds = new Set(folders.map(f => f.id));
        if (!folderIds.has(folderId)) fail('FOLDER_NOT_FOUND', '收藏夹不存在');
        let scanCursor = cursor;
        for (let round = 0; round < 5 && states.length <= pageSize; round++) {
          const { data: batch } = await reactions.where({
            userId: user._id, active: true, kind: 'bookmark',
            ...(scanCursor ? { bookmarkSortKey: db.command.lt(scanCursor) } : {}),
          }).orderBy('bookmarkSortKey', 'desc').limit(50).get();
          if (!batch.length) break;
          for (const row of batch) {
            scanCursor = row.bookmarkSortKey;
            if (resolveBookmarkFolderId(row, folderIds, defaultFolderId) === folderId) {
              states.push(row);
              if (states.length > pageSize) break;
            }
          }
          if (batch.length < 50) break;
        }
        hasMore = states.length > pageSize;
        const slice = states.slice(0, pageSize);
        nextCursor = hasMore ? slice[slice.length - 1].bookmarkSortKey : '';
        states = slice;
      } else {
        const { data: fetched } = await reactions.where({
          userId: user._id, active: true, kind: 'bookmark',
          ...(cursor ? { bookmarkSortKey: db.command.lt(cursor) } : {}),
        }).orderBy('bookmarkSortKey', 'desc').limit(pageSize + 1).get();
        hasMore = fetched.length > pageSize;
        states = fetched.slice(0, pageSize);
        nextCursor = hasMore ? states[states.length - 1].bookmarkSortKey : '';
      }
      const slice = states;
      const ids = slice.map(row => row.postId);
      if (!ids.length) return { items: [], hasMore, nextCursor };
      const { data: rows } = await posts.where({ _id: db.command.in(ids), scope: 'square', status: 'published' }).limit(pageSize).get();
      const visibleRows = await excludeBlockedPosts(rows, user);
      const byId = new Map(visibleRows.map(row => [row._id, row]));
      const savedKeys = new Map(slice.map(row => [row.postId, row.bookmarkSortKey]));
      const items = (await present(ids.map(id => byId.get(id)).filter(Boolean), user, true))
        .filter(row => row.bookmarked)
        .map(row => ({ ...row, bookmarkSortKey: savedKeys.get(row._id) }));
      return { items, hasMore, nextCursor };
    }
    // Staging documents have a separate ID prefix and never enter published feeds.
    if (action === 'prepareSquareVideo' || action === 'getSquareVideoPreparation') {
      const token = requestId(event.requestId);
      const schoolId = event.scope === 'campus' ? requireSchool(user, event.schoolId) : '';
      const id = event.scope === 'story' ? `st_${hash(`${user._id}:story:${token}`).slice(0, 40)}` : squarePostId(user._id, token, schoolId);
      if (event.scope === 'story' && event.index !== 0) fail('INVALID_STORY', '一次只能发布一段时刻视频');
      const index = event.index;
      const [item] = postMedia([event.media], user, identity);
      if (item.type !== 'video' || !Number.isInteger(index) || index < 0 || index >= MAX_POST_MEDIA) fail('INVALID_MEDIA', '视频位置无效');
      if ((await posts.doc(id).get()).data?.status === 'published') return { ready: true };
      const ref = videoReceipt(id, index, item.fileID);
      const receipt = (await ref.get()).data;
      const ready = receipt?.status === 'video_prepared' && receipt.authorId === user._id;
      if (action === 'getSquareVideoPreparation') return { ready };
      if (!ready) {
        const video = await options.processSquareVideo(item.fileID, { userId: user._id, postId: id, identity, index, ...(schoolId ? { schoolId } : {}) });
        if (!video?.fileID?.startsWith(`cloud://${identity.env}.`)) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频保存未确认');
        await ref.set({ data: { status: 'video_prepared', authorId: user._id, video, createdAt: db.serverDate() } });
      }
      return {};
    }
    if (action === 'getSquarePublication') {
      const schoolId = event.scope === 'campus' ? requireSchool(user, event.schoolId) : '';
      const id = squarePostId(user._id, requestId(event.requestId), schoolId);
      const row = (await posts.doc(id).get()).data;
      if (!row || row.authorId !== user._id || !sameScope(row, schoolId ? 'campus' : 'square', schoolId) || row.status !== 'published') return { post: null };
      const [shown] = await present([row], user);
      const quotedPost = await optionalPost(row.quotePostId, user, schoolId);
      return { post: shown, ...(quotedPost ? { quotedPost } : {}) };
    }
    if (action === 'setSquareProfilePin') {
      const id = postId(event.postId);
      if (typeof event.pinned !== 'boolean') fail('INVALID_POST', '置顶参数不正确');
      let committed;
      await db.runTransaction(async transaction => {
        const ownerRef = transaction.collection('users').doc(user._id), owner = (await ownerRef.get()).data;
        active(owner);
        const row = scopedPost((await transaction.collection('square_posts').doc(id).get()).data, id, owner);
        const schoolId = row.scope === 'campus' ? row.schoolId : '';
        if (row.authorId !== user._id) fail('FORBIDDEN', '只能置顶自己的动态');
        if (row.quotePostId || row.repostPostId) fail('INVALID_POST', '只能置顶动态标签下的普通动态');
        const { id: previous, version } = profilePin(owner, schoolId);
        const old = previous && previous !== id ? (await transaction.collection('square_posts').doc(previous).get()).data : row;
        const validOld = previous && old && old.authorId === user._id && sameScope(old, row.scope, schoolId) && old.status === 'published' && !old.quotePostId && !old.repostPostId;
        if (event.pinned && validOld && previous !== id) fail('PIN_EXISTS', '请先取消当前动态的置顶');
        if (!event.pinned && validOld && previous !== id) fail('PIN_CHANGED', '置顶状态已变化，请刷新后重试');
        const pinnedPostId = event.pinned ? id : '';
        const changed = previous !== pinnedPostId, pinVersion = version + (changed ? 1 : 0);
        if (changed) await ownerRef.update({ data: profilePinPatch(owner, schoolId, pinnedPostId, pinVersion) });
        committed = { pinnedPostId, pinVersion, row };
      });
      return { pinnedPostId: committed.pinnedPostId, pinVersion: committed.pinVersion, post: (await present([committed.row], user, true))[0] };
    }
    if (action === 'getSquareOwnStats') {
      // 由可信会话限定本人，聚合全部已发布动态，不受列表分页范围影响。
      const schoolId = schoolForProfile();
      const result = await posts.aggregate().match({ ...scopeFilter(schoolId), status: 'published', authorId: user._id })
        .group({ _id: null, receivedLikes: db.command.aggregate.sum('$likeCount') }).end();
      const count = result.list.length ? result.list[0].receivedLikes : 0;
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid received likes');
      await confirmSchool(schoolId);
      return { receivedLikes: count, ...(schoolId ? { scope: 'campus' } : {}) };
    }
    if (action === 'optimizeSquareContent') return createSquarePolisher(db, options)(event.content, user, identity, imageFiles(event.images, user, identity));
    if (action === 'processSquareAIReply') {
      const id = postId(event.postId), targetId = commentId(event.replyId);
      await readPost(id);
      const result = await ai.process(id, targetId, user, identity);
      const target = await getComment(targetId, id);
      const rootId = target.rootId || target._id;
      const root = rootId === targetId ? target : await getComment(rootId, id);
      const botReply = result.replyId ? await getComment(result.replyId, id) : null;
      return { ...result, target: (await presentComments([target], user))[0], root: (await presentComments([root], user))[0],
        ...(botReply ? { reply: (await presentComments([botReply], user))[0] } : {}), post: (await present([await readPost(id)], user))[0] };
    }
    if (action === 'setSquareCommentState') {
      const id = postId(event.postId), target = commentId(event.replyId), kind = event.kind;
      if (!['like', 'fold'].includes(kind) || typeof event.active !== 'boolean') fail('INVALID_POST', '评论操作参数不正确');
      const key = hash(`comment:${user._id}:${target}`);
      let committed;
      await db.runTransaction(async transaction => {
        // 事务内部按顺序读取；不同 SDK 的事务返回包装也不作为业务依赖。
        const actor = (await transaction.collection('users').doc(user._id).get()).data;
        active(actor);
        scopedPost((await postRef(transaction, id).get()).data, id, actor);
        const row = await getComment(target, id, transaction);
        if (row.rootId) await getComment(row.rootId, id, transaction);
        const ref = transaction.collection(tableFor(id, 'square_comment_states')).doc(key);
        const old = (await ref.get()).data;
        const field = kind === 'like' ? 'liked' : 'folded';
        const unfold = kind === 'like' && event.active && Boolean(old && old.folded);
        const changed = Boolean(old && old[field]) !== event.active;
        const state = { userId: user._id, postId: id, replyId: target, liked: Boolean(old && old.liked), folded: Boolean(old && old.folded),
          [field]: event.active, ...(unfold ? { folded: false } : {}) };
        const likeCount = kind === 'like' && changed ? Math.max(0, (row.likeCount || 0) + (event.active ? 1 : -1)) : row.likeCount || 0;
        if (changed || unfold) {
          await ref.set({ data: { ...state, updatedAt: db.serverDate() } });
          if (kind === 'like' && changed) await transaction.collection(tableFor(id, commentTable(target))).doc(target).update({ data: { likeCount } });
        }
        committed = { row: { ...row, likeCount }, state };
      });
      // 只有上面的事务提交成功才会执行到这里；重试以最后一次回调的快照为准。
      return { reply: (await presentComments([committed.row], user, [committed.state]))[0] };
    }
    if (action === 'deleteSquareReply') {
      const id = postId(event.postId), target = commentId(event.replyId);
      let committed;
      await db.runTransaction(async transaction => {
        const actor = (await transaction.collection('users').doc(user._id).get()).data;
        active(actor);
        const parentRef = postRef(transaction, id), post = scopedPost((await parentRef.get()).data, id, actor);
        const ref = transaction.collection(tableFor(id, commentTable(target))).doc(target), row = (await ref.get()).data;
        if (!row || row.postId !== id) fail('POST_NOT_FOUND', '评论不存在或已不可见');
        const ownsPost = !newsTarget && post.authorId === user._id;
        if (row.authorId !== user._id && !ownsPost) fail('FORBIDDEN', '没有权限删除这条评论');
        const root = row.rootId ? await getComment(row.rootId, id, transaction) : null;
        let updatedPost = post, updatedRoot = root;
        if (row.status !== 'deleted') {
          if (row.status !== 'published') fail('POST_NOT_FOUND', '评论不存在或已不可见');
          // 一级评论作为整组的可见性开关，无需批量改写全部楼中回复。
          const removedCount = root ? 1 : 1 + (row.replyCount || 0);
          updatedPost = { ...post, replyCount: Math.max(0, (post.replyCount || 0) - removedCount) };
          if (root) updatedRoot = { ...root, replyCount: Math.max(0, (root.replyCount || 0) - 1) };
          await ref.update({ data: { status: 'deleted', deletedAt: db.serverDate() } });
          await parentRef.update({ data: { replyCount: updatedPost.replyCount } });
          if (root) await transaction.collection(tableFor(id, 'square_replies')).doc(root._id).update({ data: { replyCount: updatedRoot.replyCount } });
        }
        committed = { post: updatedPost, root: updatedRoot, rootId: row.rootId || '' };
      });
      return { deletedId: target, rootId: committed.rootId, post: (await present([committed.post], user))[0],
        ...(committed.root ? { root: (await presentComments([committed.root], user))[0] } : {}) };
    }
    if (action === 'reportSquareReply') {
      const id = postId(event.postId), target = commentId(event.replyId), reason = event.reason;
      if (!REPORT_REASONS.includes(reason)) fail('INVALID_POST', '请选择举报原因');
      const reportId = hash(`report:comment:${user._id}:${target}`);
      const result = await writeReport(user, reason, tableFor(id, 'square_reports'), reportId, async (transaction, actor) => {
        const post = scopedPost((await postRef(transaction, id).get()).data, id, actor);
        const row = await getComment(target, id, transaction);
        if (row.rootId) await getComment(row.rootId, id, transaction);
        if (row.authorId === user._id) fail('FORBIDDEN', '不能举报自己的评论');
        return { ...(post.scope === 'campus' ? { scope: 'campus', schoolId: post.schoolId } : {}), targetType: 'comment', postId: id, replyId: target, rootId: row.rootId || '',
          authorId: row.authorId, commentContent: row.content, commentImages: row.images || [] };
      });
      return { reportId, ...result };
    }
    if (action === 'deleteSquarePost') {
      const id = postId(event.postId);
      let quotedId = '', deletedSchool = '';
      await db.runTransaction(async transaction => {
        const ownerRef = transaction.collection('users').doc(user._id), owner = (await ownerRef.get()).data;
        active(owner);
        const ref = transaction.collection('square_posts').doc(id), post = (await ref.get()).data;
        scopedPost(post?.status === 'deleted' ? { ...post, status: 'published' } : post, id, owner);
        deletedSchool = post.scope === 'campus' ? post.schoolId : '';
        if (post.authorId !== user._id) fail('FORBIDDEN', '只能删除自己发布的动态');
        const quoteRef = post.quotePostId && transaction.collection('square_posts').doc(post.quotePostId);
        const quote = quoteRef ? (await quoteRef.get()).data : null;
        const pin = profilePin(owner, deletedSchool);
        if (pin.id === id) await ownerRef.update({ data: profilePinPatch(owner, deletedSchool, '', pin.version + 1) });
        if (post.status !== 'deleted') {
          await ref.update({ data: { status: 'deleted', deletedAt: db.serverDate(), ...(post.poll ? { hasPoll: false, pollDeleted: true } : {}) } });
          if (sameScope(quote, post.scope, deletedSchool)) await quoteRef.update({ data: { quoteCount: Math.max(0, (quote.quoteCount || 0) - 1), quoteVersion: (quote.quoteVersion || 0) + 1 } });
        }
        if (sameScope(quote, post.scope, deletedSchool) && quote.status === 'published') quotedId = quote._id;
      });
      const quotedPost = await optionalPost(quotedId, user, deletedSchool);
      return { deletedId: id, ...(quotedPost ? { quotedPost } : {}) };
    }
    if (action === 'reportSquareUser') {
      const reason = event.reason;
      if (!REPORT_REASONS.includes(reason)) fail('INVALID_POST', '请选择举报原因');
      const target = await profileOwner(event.accountId, user);
      if (target._id === user._id) fail('FORBIDDEN', '不能举报自己');
      const refId = hash(`report:user:${user._id}:${target._id}`);
      return writeReport(user, reason, 'square_reports', refId, async transaction => {
        const reported = await recheckProfile(target, transaction);
        return { targetType: 'user', authorId: reported._id, accountId: reported.accountId, nickname: reported.nickname || '' };
      });
    }
    if (action === 'reportSquarePost') {
      const id = postId(event.postId), reason = event.reason;
      if (!REPORT_REASONS.includes(reason)) fail('INVALID_POST', '请选择举报原因');
      const reportId = hash(`report:${user._id}:${id}`);
      const result = await writeReport(user, reason, tableFor(id, 'square_reports'), reportId, async (transaction, actor) => {
        const post = scopedPost((await postRef(transaction, id).get()).data, id, actor);
        if (post.authorId === user._id) fail('FORBIDDEN', '不能举报自己的动态');
        return { ...(post.scope === 'campus' ? { scope: 'campus', schoolId: post.schoolId } : {}), postId: id, authorId: post.authorId, postContent: post.content };
      });
      return { reportId, ...result };
    }
    if (action === 'editSquarePost') {
      const input = event.post;
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_POST', '编辑页面需要更新，请重新编译后重试');
      if (Object.keys(input).some(key => !['postId', 'content', 'images', 'media', 'declaration', 'campusBusiness'].includes(key))) fail('INVALID_POST', '编辑参数不正确，请重新打开编辑页');
      const id = postId(input.postId);
      if (isNewsId(id)) fail('INVALID_POST', '该动态不支持编辑');
      const existing = scopedPost((await posts.doc(id).get()).data, id, user);
      const schoolId = existing.scope === 'campus' ? existing.schoolId : '';
      if (existing.authorId !== user._id) fail('FORBIDDEN', '只能编辑自己发布的动态');
      if (existing.repostPostId) fail('INVALID_POST', '仅转发的动态不支持编辑');
      let setup;
      if (input.campusBusiness !== undefined) {
        if (!schoolId) fail('INVALID_CAMPUS_STATUS', '该动态无需填写业务信息');
        setup = campusBusiness.publicationBusiness(existing.campusSection, input.campusBusiness, false);
        if (!Object.keys(setup).length || !campusBusiness.needsSetup(existing) && Object.keys(setup).some(key => setup[key] !== existing[key])) {
          fail('INVALID_CAMPUS_STATUS', '该动态的业务信息已设置，请刷新后重试');
        }
      }
      const declaration = input.declaration !== undefined ? input.declaration : (DECLARATIONS.includes(existing.declaration) ? existing.declaration : 'none');
      if (!DECLARATIONS.includes(declaration)) fail('INVALID_POST', '请选择有效的内容声明');
      if (input.media !== undefined && input.images !== undefined) fail('INVALID_MEDIA', '请使用同一组媒体文件发布');
      const existingImages = new Set([
        ...(existing.images || []),
        ...((existing.media || []).filter(item => item && item.type === 'image').map(item => item.fileID)),
      ]);
      const existingVideos = new Map((existing.media || []).filter(item => item && item.type === 'video').map(item => [item.fileID, item]));
      const rawItems = input.media !== undefined
        ? (Array.isArray(input.media) ? input.media : fail('INVALID_MEDIA', '动态媒体参数不正确'))
        : input.images !== undefined
          ? (Array.isArray(input.images) ? input.images.map(fileID => ({ type: 'image', fileID })) : fail('INVALID_IMAGES', '图片参数不正确'))
          : (existing.media && existing.media.length ? existing.media : (existing.images || []).map(fileID => ({ type: 'image', fileID })));
      checkPostMediaLimits(rawItems);
      const seenFiles = new Set(), plan = [], newImageUploads = [], newMediaUploads = [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object' || !['image', 'video'].includes(item.type) || typeof item.fileID !== 'string' || !item.fileID) {
          fail('INVALID_MEDIA', '动态媒体参数不正确');
        }
        if (seenFiles.has(item.fileID)) fail('INVALID_MEDIA', '请勿重复提交相同的媒体文件');
        seenFiles.add(item.fileID);
        if (item.type === 'image' && existingImages.has(item.fileID)) {
          plan.push({ kind: 'existing-image', fileID: item.fileID });
        } else if (item.type === 'video' && existingVideos.has(item.fileID)) {
          plan.push({ kind: 'existing-video', item: existingVideos.get(item.fileID) });
        } else if (item.type === 'image') {
          imageFiles([item.fileID], user, identity, 3);
          newImageUploads.push(item.fileID);
          plan.push({ kind: 'new-image', fileID: item.fileID });
        } else {
          const [validated] = postMedia([item], user, identity);
          newMediaUploads.push(validated);
          plan.push({ kind: 'new-video', item: validated });
        }
      }
      if (typeof input.content === 'string' && Array.from(input.content).length > 150) fail('INVALID_POST', '最多输入150字（含空格和标点）');
      const hasMedia = plan.length > 0;
      if (existing.poll && hasMedia) fail('INVALID_POLL', '含投票的动态不能添加图片或视频');
      const content = (!existing.poll && (hasMedia || existing.quotePostId)) && typeof input.content === 'string' && !input.content.trim() ? '' : text(input.content, 150);
      if (content) await checked(content, identity);
      let processedImages = [];
      if (newImageUploads.length) {
        if (!options.processSquareImages) fail('IMAGE_UPLOAD_UNAVAILABLE', '图片发布服务尚未更新，请重新部署 userService');
        try { processedImages = await options.processSquareImages(newImageUploads, { userId: user._id, postId: id, identity, ...(schoolId ? { schoolId } : {}) }); }
        catch (error) {
          if (error.code === 'INVALID_IMAGES') throw error;
          fail('IMAGE_UPLOAD_UNAVAILABLE', '图片保存失败，请稍后重试');
        }
        if (!Array.isArray(processedImages) || processedImages.length !== newImageUploads.length ||
            processedImages.some(file => typeof file !== 'string' || !file.startsWith(`cloud://${identity.env}.`))) {
          fail('IMAGE_UPLOAD_UNAVAILABLE', '图片保存未确认，请重试');
        }
      }
      const images = [], media = [];
      let newImageIndex = 0;
      const context = { userId: user._id, postId: id, identity, ...(schoolId ? { schoolId } : {}) };
      const deadline = Date.now() + 45000;
      for (const [index, entry] of plan.entries()) {
        if (entry.kind === 'existing-image') {
          images.push(entry.fileID);
          media.push({ type: 'image', fileID: entry.fileID });
        } else if (entry.kind === 'new-image') {
          const fileID = processedImages[newImageIndex++];
          images.push(fileID);
          media.push({ type: 'image', fileID });
        } else if (entry.kind === 'existing-video') {
          media.push(entry.item);
        } else {
          if (!options.processSquareVideo) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频发布服务尚未更新，请重新部署 userService');
          try {
            const video = await options.processSquareVideo(entry.item.fileID, { ...context, index, deadline });
            const [poster] = entry.item.poster ? await options.processSquareImages([entry.item.poster], context) : [];
            const prefix = `cloud://${identity.env}.`;
            if (!video || !video.fileID?.startsWith(prefix) || (entry.item.poster && !poster?.startsWith(prefix))) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频保存未确认，请重试');
            media.push({ type: 'video', fileID: video.fileID, width: video.width, height: video.height, ...(poster ? { poster } : {}) });
          } catch (error) {
            if (SQUARE_CODES.includes(error.code)) throw error;
            fail('VIDEO_UPLOAD_UNAVAILABLE', '视频保存失败，请稍后重试');
          }
        }
      }
      const hasVideo = media.some(item => item.type === 'video');
      await db.runTransaction(async transaction => {
        const actor = (await transaction.collection('users').doc(user._id).get()).data;
        active(actor);
        const ref = transaction.collection('square_posts').doc(id);
        const saved = scopedPost((await ref.get()).data, id, actor);
        if (saved.authorId !== user._id) fail('FORBIDDEN', '只能编辑自己发布的动态');
        const pendingSetup = setup && campusBusiness.needsSetup(saved);
        if (setup && (saved.campusSection !== existing.campusSection || !pendingSetup && Object.keys(setup).some(key => setup[key] !== saved[key]))) {
          fail('INVALID_CAMPUS_STATUS', '业务信息已更新，请刷新后重试');
        }
        // 只更新内容、媒体、声明和编辑时间，保留原始 createdAt 与 sortKey，不改变动态位置。
        await ref.update({ data: { content, images, hasImages: images.length > 0, declaration,
          media: hasVideo ? media : [], editedAt: db.serverDate(), ...(pendingSetup ? { ...setup, campusBusinessVersion: (saved.campusBusinessVersion || 0) + 1 } : {}) } });
      });
      return { post: (await present([await readPost(id)], user))[0] };
    }
    if (action === 'publishSquarePost' || action === 'publishCampusPost' || action === 'publishSquareReply') {
      const isReply = action === 'publishSquareReply';
      const isCampusPost = action === 'publishCampusPost';
      // 顶层 event 还会带有云平台的调用元数据，只校验独立的业务对象。
      const input = event.post;
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_POST', '发布页面需要更新，请重新编译后重试');
      if (Object.keys(input).some(key => !['content', 'requestId', 'scope', 'images', ...(isReply ? ['postId', 'replyToId', 'askAI'] : ['declaration', 'quotePostId', 'repostPostId', 'media', ...(isCampusPost ? ['campusSection', 'campusBusiness'] : ['poll'])])].includes(key))) fail('INVALID_POST', '发布参数不正确，请重新打开发布页');
      if (isReply && input.askAI !== undefined && typeof input.askAI !== 'boolean') fail('INVALID_POST', 'AI 唤起参数不正确');
      const askAI = isReply && input.askAI === true;
      if (newsTarget && askAI) fail('INVALID_POST', '新闻评论暂不支持问问小萃');
      const scope = isCampusPost ? 'campus' : 'square';
      if (input.scope !== scope) fail('INVALID_POST', '发布板块不正确');
      const campusSection = input.campusSection;
      if (isCampusPost && !categories.has(campusSection)) fail('INVALID_POST', '请选择校园动态分类');
      const parentId = isReply ? postId(input.postId) : '';
      const parent = isReply ? await readPost(parentId) : null;
      const schoolId = isCampusPost ? requireSchool(user, event.schoolId) : parent?.scope === 'campus' ? parent.schoolId : '';
      const repostId = !isReply && input.repostPostId !== undefined ? postId(input.repostPostId) : '';
      const business = isCampusPost ? campusBusiness.publicationBusiness(campusSection, input.campusBusiness, repostId) : {};
      if (repostId && (input.content !== '' || input.quotePostId !== undefined || input.images !== undefined || input.media !== undefined || input.poll !== undefined ||
          input.declaration !== undefined && input.declaration !== 'repost')) fail('INVALID_POST', '仅转发只能携带原动态');
      const validatedPoll = !isReply && !isCampusPost && input.poll !== undefined ? validatePollInput(input.poll) : null;
      const declaration = repostId ? 'repost' : !isReply && input.declaration !== undefined ? input.declaration : 'none';
      if (!DECLARATIONS.includes(declaration)) fail('INVALID_POST', '请选择有效的内容声明');
      const quoteId = !isReply && input.quotePostId !== undefined ? postId(input.quotePostId) : '';
      async function referenced(source = db) {
        const targetId = repostId || quoteId;
        if (!targetId) return null;
        const read = async id => {
          const row = (await source.collection('square_posts').doc(id).get()).data;
          if (!sameScope(row, scope, schoolId) || row.status !== 'published' || await postAuthorBlocked(row, user, source)) {
            if (repostId) fail('REPOST_UNAVAILABLE', '原动态已删除或不可见，无法转发');
            fail('QUOTE_UNAVAILABLE', '被引用的动态已删除或不可见，请移除引用后重试');
          }
          return row;
        };
        const row = await read(targetId);
        if (!repostId || !row.repostPostId) return row;
        const original = await read(row.repostPostId);
        if (original.repostPostId) fail('REPOST_UNAVAILABLE', '原动态已不可见，无法转发');
        return original;
      }
      if (input.media !== undefined && input.images !== undefined) fail('INVALID_MEDIA', '请使用同一组媒体文件发布');
      const mediaSources = postMedia(input.media, user, identity);
      const sources = mediaSources.length ? mediaSources.filter(item => item.type === 'image').map(item => item.fileID) :
        imageFiles(input.images, user, identity, isReply ? 3 : MAX_POST_MEDIA);
      if (validatedPoll && (sources.length || mediaSources.length)) fail('INVALID_POLL', '投票不能与图片或视频同时发布');
      // 动态与回复都按原始 Unicode 码点计数，空格、换行和标点也占额度。
      const maximum = isReply ? 300 : 150;
      if (typeof input.content === 'string' && Array.from(input.content).length > maximum) fail('INVALID_POST', `最多输入${maximum}字（含空格和标点）`);
      const content = (!validatedPoll && (sources.length || mediaSources.length || quoteId || repostId)) && typeof input.content === 'string' && !input.content.trim() ? '' : text(input.content, maximum);
      const token = requestId(input.requestId);
      if (isReply && input.replyToId !== undefined) commentId(input.replyToId);
      const child = isReply && Boolean(input.replyToId);
      const id = isReply ? `${child ? 'c' : 'r'}_${hash(`${user._id}:${parentId}:${token}`).slice(0, 40)}` : squarePostId(user._id, token, schoolId);
      if (quoteId === id || repostId === id) fail('INVALID_POST', '不能使用本次发布的动态作为来源');
      const collectionName = tableFor(parentId, child ? 'square_reply_children' : isReply ? 'square_replies' : 'square_posts');
      const [target, previous] = await Promise.all([
        child ? getComment(input.replyToId, parentId) : Promise.resolve(null), db.collection(collectionName).doc(id).get()]);
      if (target && (target.ancestorIds || []).length >= 64) fail('INVALID_POST', '回复层级过多，请直接回复这条一级评论');
      const rootId = target ? target.rootId || target._id : '';
      const existing = previous.data;
      const conflicts = saved => (isCampusPost && (saved.campusSection !== campusSection ||
        business.campusBusinessType !== undefined && saved.campusBusinessType !== business.campusBusinessType ||
        ['campusStartsAt', 'campusEndsAt'].some(key => saved[key] !== business[key]))) || saved.content !== content || (saved.replyToId || '') !== (target ? target._id : '') ||
        isReply && Boolean(saved.askAI) !== askAI ||
        JSON.stringify(saved.imageSources || []) !== JSON.stringify(sources) || !isReply && (
          JSON.stringify(saved.mediaSources || []) !== JSON.stringify(mediaSources) || (saved.declaration || 'none') !== declaration || (saved.quotePostId || '') !== quoteId ||
          (saved.repostRequestPostId || saved.repostPostId || '') !== repostId || !samePollInput(saved.poll, validatedPoll));
      if (existing && conflicts(existing)) fail('REQUEST_CONFLICT', '相同提交标识的内容或回复对象已变更，请重新提交');
      if (!existing && parent) await requireOpenComments(db, parent);
      if (!existing) await referenced();
      const textToCheck = validatedPoll ? pollCheckText(content, validatedPoll) : content;
      if (!existing && textToCheck) await checked(textToCheck, identity);
      let images = existing && existing.images || [];
      if (!existing && sources.length) {
        if (!options.processSquareImages) fail('IMAGE_UPLOAD_UNAVAILABLE', '图片发布服务尚未更新，请重新部署 userService');
        try { images = await options.processSquareImages(sources, { userId: user._id, postId: id, identity, ...(schoolId ? { schoolId } : {}) }); }
        catch (error) {
          if (error.code === 'INVALID_IMAGES') throw error;
          fail('IMAGE_UPLOAD_UNAVAILABLE', '图片保存失败，请稍后重试');
        }
        if (!Array.isArray(images) || images.length !== sources.length || images.some(file => typeof file !== 'string' || !file.startsWith(`cloud://${identity.env}.`))) fail('IMAGE_UPLOAD_UNAVAILABLE', '图片保存未确认，请重试');
      }
      const media = [];
      if (!existing && mediaSources.length) {
        let imageIndex = 0;
        const context = { userId: user._id, postId: id, identity, ...(schoolId ? { schoolId } : {}) };
        const deadline = Date.now() + 45000;
        for (const [index, item] of mediaSources.entries()) {
          if (item.type === 'image') {
            media.push({ type: 'image', fileID: images[imageIndex++] });
            continue;
          }
          if (!options.processSquareVideo) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频发布服务尚未更新，请重新部署 userService');
          try {
            const prepared = event.preparedVideos === true && (await videoReceipt(id, index, item.fileID).get()).data;
            if (event.preparedVideos === true && (!prepared || prepared.status !== 'video_prepared' || prepared.authorId !== user._id)) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频准备未完成，请重试');
            const video = prepared ? prepared.video : await options.processSquareVideo(item.fileID, { ...context, index, deadline });
            const [poster] = item.poster ? await options.processSquareImages([item.poster], context) : [];
            const prefix = `cloud://${identity.env}.`;
            if (!video || !video.fileID?.startsWith(prefix) || (item.poster && !poster?.startsWith(prefix))) fail('VIDEO_UPLOAD_UNAVAILABLE', '视频保存未确认，请重试');
            media.push({ type: 'video', fileID: video.fileID, width: video.width, height: video.height, ...(poster ? { poster } : {}) });
          } catch (error) {
            if (SQUARE_CODES.includes(error.code)) throw error;
            fail('VIDEO_UPLOAD_UNAVAILABLE', '视频保存失败，请稍后重试');
          }
        }
      }
      await db.runTransaction(async transaction => {
        const actor = (await transaction.collection('users').doc(user._id).get()).data;
        active(actor);
        if (schoolId) requireSchool(actor, schoolId);
        const ref = transaction.collection(collectionName).doc(id);
        const parentRef = parent && postRef(transaction, parent._id);
        const saved = (await ref.get()).data;
        const latestParent = parentRef ? scopedPost((await parentRef.get()).data, parent._id, actor) : null;
        const latestTarget = target ? await getComment(target._id, parent._id, transaction) : null;
        const root = target && (rootId === target._id ? latestTarget : await getComment(rootId, parent._id, transaction));
        const latestSource = saved ? null : await referenced(transaction);
        if (saved) {
          if (conflicts(saved)) fail('REQUEST_CONFLICT', '本次内容已提交，请勿重复修改请求');
          return;
        }
        if (latestParent) {
          if (await postAuthorBlocked(latestParent, user, transaction)) fail('USER_BLOCKED', '对方已被你拉黑');
          await requireOpenComments(transaction, latestParent);
        }
        const aiFields = isReply && !newsTarget ? await ai.enqueue(transaction, { _id: id, authorId: user._id, postId: parent._id, content, askAI,
          ancestorIds: target ? [...(latestTarget.ancestorIds || []), latestTarget._id] : [] }) : {};
        await ref.set({ data: { scope: newsTarget ? 'news' : schoolId ? 'campus' : 'square', ...(schoolId ? { schoolId } : {}),
          ...(isCampusPost ? { campusSection, ...business } : {}), status: 'published', authorId: user._id, content, ...aiFields,
          createdAt: db.serverDate(), sortKey: `${String(Date.now()).padStart(16, '0')}_${id}`,
          ...(isReply ? { postId: parent._id, likeCount: 0, replyCount: 0, askAI, images, imageSources: sources,
            ...(target ? { rootId, replyToId: target._id, replyToAuthorId: latestTarget.authorId, ancestorIds: [...(latestTarget.ancestorIds || []), latestTarget._id] } : {}) }
            : { likeCount: 0, bookmarkCount: 0, replyCount: 0, repostCount: 0, quoteCount: 0, quoteVersion: 0, images, imageSources: sources, hasImages: images.length > 0, declaration,
              ...(validatedPoll ? { hasPoll: true, poll: buildPollDocument(validatedPoll, clock()) } : {}),
              ...(media.length ? { media, mediaSources } : {}), ...(quoteId ? { quotePostId: quoteId } : {}),
              ...(repostId ? { repostPostId: latestSource._id, ...(latestSource._id !== repostId ? { repostRequestPostId: repostId } : {}) } : {}) }) } });
        if (event.preparedVideos === true) {
          for (const [index, item] of mediaSources.entries()) {
            if (item.type === 'video') await videoReceipt(id, index, item.fileID, transaction.collection('square_posts')).remove();
          }
        }
        if (parentRef) await parentRef.update({ data: { replyCount: (latestParent.replyCount || 0) + 1 } });
        if (root) await transaction.collection(tableFor(parentId, 'square_replies')).doc(rootId).update({ data: { replyCount: (root.replyCount || 0) + 1 } });
        if (quoteId) await transaction.collection('square_posts').doc(quoteId).update({ data: { quoteCount: (latestSource.quoteCount || 0) + 1, quoteVersion: (latestSource.quoteVersion || 0) + 1 } });
      });
      if (isReply) {
        const [saved, root, post] = await Promise.all([db.collection(collectionName).doc(id).get(),
          rootId ? getComment(rootId, parent._id) : Promise.resolve(null), readPost(parent._id)]);
        const [displayComments, displayPosts] = await Promise.all([presentComments([saved.data, ...(root ? [root] : [])], user), present([post], user)]);
        return { reply: displayComments[0], ...(root ? { root: displayComments[1] } : {}), post: displayPosts[0] };
      }
      const quotedPost = await optionalPost(quoteId, user, schoolId);
      return { post: (await present([await getPost(id, user)], user))[0], ...(quotedPost ? { quotedPost } : {}) };
    }
    if (action === 'setSquareReaction') {
      const id = postId(event.postId), kind = event.kind;
      if (!['like', 'bookmark'].includes(kind) || typeof event.active !== 'boolean') fail('INVALID_POST', '不支持此互动操作');
      if (newsTarget && kind === 'like') fail('NEWS_LIKES_DISABLED', '全球动态暂不支持点赞');
      const key = hash(`${id}:${user._id}:${kind}`);
      await db.runTransaction(async transaction => {
        const actor = (await transaction.collection('users').doc(user._id).get()).data;
        active(actor);
        const parentRef = postRef(transaction, id), post = scopedPost((await parentRef.get()).data, id, actor);
        const schoolId = post.scope === 'campus' ? post.schoolId : '';
        if (await postAuthorBlocked(post, user, transaction)) fail('USER_BLOCKED', '对方已被你拉黑');
        const stateRef = transaction.collection(tableFor(id, 'square_interactions')).doc(key), state = (await stateRef.get()).data;
        if (Boolean(state && state.active) === event.active) return;
        const timestamp = Date.now();
        const bookmarkFolderId = event.active && kind === 'bookmark' && !newsTarget ? (schoolId ? normalizeUserFolders(actor.campusBookmarkGroups?.find(group => group.schoolId === schoolId), 'campus-default').defaultFolderId : resolveDefaultFolderId(actor)) : '';
        await stateRef.set({ data: { userId: user._id, postId: id, kind: reactionKind(kind, schoolId), ...(schoolId ? { schoolId } : {}), active: event.active,
          updatedAt: db.serverDate(), ...(event.active && kind === 'like' ? { likedAt: timestamp } : {}),
          ...(event.active && kind === 'bookmark' && !newsTarget ? {
            bookmarkSortKey: `${String(timestamp).padStart(16, '0')}_${id}`,
            folderId: bookmarkFolderId,
          } : {}) } });
        if (kind === 'like') await parentRef.update({ data: { likeCount: Math.max(0, (post.likeCount || 0) + (event.active ? 1 : -1)) } });
        else if (kind === 'bookmark' && !newsTarget) await parentRef.update({ data: { bookmarkCount: Math.max(0, (post.bookmarkCount || 0) + (event.active ? 1 : -1)) } });
      });
      return { post: (await present([await readPost(id)], user))[0] };
    }
    fail('INVALID_ACTION', '不支持此操作');
  };
}

module.exports = { createSquareService, SQUARE_ACTIONS, SQUARE_CODES };
