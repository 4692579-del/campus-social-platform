const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./helpers/certification-fixture');
const { XIAOCUI_ACCOUNT_ID } = require('../cloudfunctions/userServiceNode20/xiaocui-profile');
const { BOT_ID } = require('../cloudfunctions/userServiceNode20/square-ai');
const { presentation } = require('../cloudfunctions/userServiceNode20/campus-business');
const { businessCard, nextStatusChange } = require('../miniprogram/utils/campus-business');

async function campusFixture(options) {
  const f = fixture(options);
  const outsider = { openid: 'outsider', env: 'test' };
  const unverified = { openid: 'unverified', env: 'test' };
  for (const [identity, schoolId] of [[f.alice, 'school-a'], [f.bob, 'school-a'], [outsider, 'school-b'], [unverified, '']]) {
    const user = await f.login(identity);
    if (schoolId) Object.assign(f.users.get(user._id), { role: 'student', certificationStatus: 'approved', schoolId });
  }
  const call = (action, fields = {}, identity = f.alice) => f.handle({ action, ...fields }, identity);
  const publish = (requestId, fields = {}, identity = f.alice) => call('publishCampusPost', { post: {
    scope: 'campus', campusSection: 'daily', content: '一条校园动态', requestId, ...fields,
  } }, identity);
  return { ...f, outsider, unverified, call, publish };
}

test('校园动态按可信认证学校和分类分页，公开列表与跨校入口拒绝校园内容', async () => {
  const f = await campusFixture();
  const { square: { post } } = await f.publish('campus-post-request-1');
  const { square: { post: help } } = await f.publish('campus-post-request-2', { campusSection: 'help' });
  const other = await f.publish('campus-post-request-1', {}, f.outsider);
  assert.notEqual(other.square.post._id, post._id);
  assert.equal(f.squarePosts.get(post._id).schoolId, 'school-a');
  assert.equal((await f.publish('campus-post-request-1', { campusSection: 'help' })).code, 'REQUEST_CONFLICT');
  assert.equal((await f.publish('campus-post-request-3', { schoolId: 'school-b' })).code, 'INVALID_POST');
  assert.equal((await f.publish('campus-post-request-4', {}, f.unverified)).code, 'CAMPUS_SCHOOL_REQUIRED');
  const all = await f.call('listCampusPosts', {}, f.bob);
  assert.deepEqual(new Set(all.square.items.map(row => row._id)), new Set([post._id, help._id]));
  const daily = await f.call('listCampusPosts', { category: 'daily' }, f.bob);
  assert.deepEqual(daily.square.items.map(row => row._id), [post._id]);
  assert.equal((await f.call('listCampusPosts', { schoolId: 'school-a' }, f.outsider)).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.equal((await f.call('listCampusPosts', {}, f.unverified)).code, 'CAMPUS_SCHOOL_REQUIRED');
  assert.deepEqual((await f.call('listCampusPosts', { cursor: daily.square.nextCursor, category: 'daily' }, f.bob)).square.items, []);
  assert.deepEqual((await f.call('listSquarePosts', { personalize: true }, f.bob)).square.items, []);
  assert.equal((await f.call('getSquarePost', { postId: post._id }, f.bob)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('getSquarePost', { postId: post._id, campus: true }, f.bob)).square.post._id, post._id);
  assert.equal((await f.call('getSquarePost', { postId: post._id, campus: true }, f.outsider)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('publishSquarePost', { post: {
    scope: 'square', requestId: 'square-copy-request-1', content: '', quotePostId: post._id,
  } })).code, 'QUOTE_UNAVAILABLE');
});

test('校园业务状态只接受两项、限制作者和学校，完成后仍可互动', async () => {
  const f = await campusFixture();
  const published = await f.publish('campus-business-help-req', { campusSection: 'help' });
  const post = published.square.post;
  assert.equal(post.campusBusiness.current.label, '待解决');
  const update = { postId: post._id, campus: true, schoolId: 'school-a', status: 'resolved', version: 0 };
  assert.equal((await f.call('setCampusBusinessStatus', update, f.bob)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('setCampusBusinessStatus', update, f.outsider)).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, schoolId: 'school-b' }, f.outsider)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('setCampusBusinessStatus', update, f.unverified)).code, 'CAMPUS_SCHOOL_REQUIRED');
  const saved = await f.call('setCampusBusinessStatus', update);
  assert.equal(saved.square.campusBusiness.current.label, '已解决');
  assert.equal(saved.square.campusBusiness.current.tone, 'gray');
  assert.equal(saved.square.campusBusiness.version, 1);
  assert.equal((await f.call('setCampusBusinessStatus', update)).square.campusBusiness.version, 1);
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, status: 'closed' })).code, 'INVALID_CAMPUS_STATUS');
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, status: 'closed', version: 1 })).code, 'INVALID_CAMPUS_STATUS');
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, status: 'pending' })).code, 'INVALID_CAMPUS_STATUS');
  const read = await f.call('listCampusPosts', {}, f.bob);
  assert.equal(read.square.items[0].campusBusiness.current.key, 'resolved');
  const reply = await f.call('publishSquareReply', { campus: true, post: { scope: 'square', postId: post._id,
    requestId: 'campus-closed-reply-req', content: '仍然可以留言' } }, f.bob);
  assert.equal(reply.success, true);
  const reopened = await f.call('setCampusBusinessStatus', { ...update, status: 'pending', version: 1 });
  assert.equal(reopened.square.campusBusiness.current.key, 'pending');
});

test('旧校园活动允许作者补充起止时间，禁止跨校补填或覆盖已保存的时间', async () => {
  const f = await campusFixture();
  const { square: { post } } = await f.publish('legacy-campus-business-001');
  const id = post._id, row = f.squarePosts.get(id);
  row.campusSection = 'events';
  const schedule = { startsAt: Date.now() + 3600000, endsAt: Date.now() + 7200000 };
  const get = identity => f.call('getSquarePost', { postId: id, campus: true }, identity);
  assert.equal((await get(f.alice)).square.post.campusBusinessSetupRequired, true);
  assert.equal((await get(f.bob)).square.post.campusBusinessSetupRequired, undefined);
  const edit = (business, identity) => f.call('editSquarePost', { campus: true, post: {
    postId: id, content: post.content, ...(business ? { campusBusiness: business } : {}),
  } }, identity);
  assert.equal((await edit(schedule, f.bob)).code, 'FORBIDDEN');
  assert.equal((await edit(schedule, f.outsider)).code, 'POST_NOT_FOUND');
  assert.equal((await edit(undefined, f.alice)).square.post.campusBusinessSetupRequired, true);
  const marked = await f.call('setCampusBusinessStatus', { postId: id, campus: true, schoolId: 'school-a', status: 'ended', version: 0 });
  assert.equal(marked.square.campusBusiness.version, 1);
  const saved = await edit(schedule, f.alice);
  assert.equal(saved.square.post.campusBusiness.current.label, '活动已结束');
  assert.equal(saved.square.post.campusBusiness.startsAt, schedule.startsAt);
  assert.equal(saved.square.post.campusBusiness.version, 2);
  assert.equal(saved.square.post.campusBusinessSetupRequired, undefined);
  assert.equal((await edit(schedule, f.alice)).square.post.campusBusiness.version, 2);
  assert.equal((await edit({ ...schedule, endsAt: schedule.endsAt + 1 }, f.alice)).code, 'INVALID_CAMPUS_STATUS');
  assert.equal(f.squarePosts.get(id).sortKey, row.sortKey);
});

test('五个分区无需选择类型，旧帖可以读取，活动完成状态可以切换', async () => {
  const f = await campusFixture();
  for (const [section, type, label, legacyComplete] of [
    ['help', undefined, '待解决', 'closed'], ['lost-found', undefined, '寻找中', 'closed'],
    ['lost-found', 'found', '待认领', 'closed'], ['partners', undefined, '招募中', 'stopped'],
    ['missed-connections', undefined, '寻人中', 'ended'], ['missed-connections', 'confession', '等待回应', 'ended'],
  ]) {
    const result = await f.publish(`campus-business-type-${section}-${type}`, { campusSection: section, ...(type ? { campusBusiness: { type } } : {}) });
    const { post } = result.square;
    assert.equal(post.campusBusiness.current.label, label);
    assert.equal(post.campusBusiness.choices.length, 2);
    const row = f.squarePosts.get(post._id);
    const completed = presentation({ ...row, campusBusinessStatus: legacyComplete });
    assert.equal(completed.current.key, completed.choices[1].key);
    assert.notEqual(completed.current.label, completed.choices[1].label);
    assert.equal(completed.current.tone, 'gray');
    assert.equal(businessCard(completed).completed, true);
  }
  assert.equal((await f.publish('campus-business-invalid-type', { campusSection: 'lost-found', campusBusiness: { type: 'looking' } })).code, 'INVALID_CAMPUS_STATUS');
  const startsAt = Date.now() + 3600000, endsAt = startsAt + 3600000;
  assert.equal((await f.publish('campus-business-invalid-event', { campusSection: 'events', campusBusiness: { startsAt, endsAt: startsAt } })).code, 'INVALID_CAMPUS_STATUS');
  const { square: { post } } = await f.publish('campus-business-event', { campusSection: 'events', campusBusiness: { startsAt, endsAt } });
  const row = f.squarePosts.get(post._id);
  assert.equal(presentation(row, startsAt - 1).current.label, '即将开始');
  assert.equal(presentation(row, startsAt).current.label, '进行中');
  assert.equal(presentation(row, endsAt).current.label, '活动已结束');
  assert.equal(businessCard(post.campusBusiness, startsAt).label, '进行中');
  assert.equal(nextStatusChange(post.campusBusiness, startsAt), endsAt);
  assert.equal(businessCard(post.campusBusiness, endsAt).completed, true);
  assert.equal(presentation({ ...row, campusBusinessStatus: 'cancelled' }).current.label, '活动已取消');
  const update = { postId: post._id, campus: true, schoolId: 'school-a', version: 0 };
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, status: 'cancelled' })).code, 'INVALID_CAMPUS_STATUS');
  assert.equal((await f.call('setCampusBusinessStatus', { ...update, status: 'ended' })).square.campusBusiness.current.label, '活动已结束');
  const reopened = await f.call('setCampusBusinessStatus', { ...update, status: 'ongoing', version: 1 });
  assert.equal(reopened.square.campusBusiness.current.label, '即将开始');
  assert.equal(presentation(f.squarePosts.get(post._id), endsAt).current.tone, 'blue');
});

test('校园评论、互动、收藏夹和引用按校园归属写入，同校能读且公开记录保持隔离', async () => {
  const f = await campusFixture();
  const { square: { post } } = await f.publish('campus-post-request-1');
  const postId = post._id, target = { postId, campus: true };
  const reply = { scope: 'square', postId, requestId: 'campus-reply-request-1', content: '同校评论' };
  assert.equal((await f.call('publishSquareReply', { campus: true, post: reply }, f.outsider)).code, 'POST_NOT_FOUND');
  const result = await f.call('publishSquareReply', { campus: true, post: reply }, f.bob);
  const comment = result.square.reply;
  assert.equal(f.squareReplies.get(comment._id).scope, 'campus');
  assert.equal((await f.call('listSquareReplies', target, f.outsider)).code, 'POST_NOT_FOUND');
  const status = await f.call('setSquareCommentState', { ...target, replyId: comment._id, kind: 'like', active: true });
  assert.equal(status.square.reply.liked, true);
  assert.equal((await f.call('listSquareReplies', target)).square.items[0].content, '同校评论');
  assert.deepEqual((await f.call('listSquareOwnReplies', {}, f.bob)).square.items, []);
  assert.equal((await f.call('setSquareReaction', { ...target, kind: 'like', active: true }, f.outsider)).code, 'POST_NOT_FOUND');
  for (const kind of ['like', 'bookmark']) assert.equal((await f.call('setSquareReaction', { ...target, kind, active: true }, f.bob)).success, true);
  assert.deepEqual((await f.call('listSquareLikedPosts', {}, f.bob)).square.items, []);
  assert.deepEqual((await f.call('listSquareBookmarkedPosts', {}, f.bob)).square.items, []);
  assert.equal((await f.call('listCampusLikedPosts', {}, f.bob)).square.items[0]._id, postId);
  const folder = { schoolId: 'school-a', folderId: 'campus-default' };
  assert.equal((await f.call('listCampusBookmarkedPosts', folder, f.bob)).square.items[0]._id, postId);
  const quoted = await f.publish('campus-quote-request-01', { content: '', quotePostId: postId }, f.bob);
  assert.equal(quoted.square.post.quote.content, '一条校园动态');
  assert.equal(quoted.square.quotedPost.quoteCount, 1);
  const crossSchool = await f.publish('campus-quote-request-02', { content: '', quotePostId: postId }, f.outsider);
  assert.equal(crossSchool.code, 'QUOTE_UNAVAILABLE');
  assert.equal((await f.call('deleteSquarePost', target)).success, true);
  assert.deepEqual((await f.call('listCampusBookmarkedPosts', folder, f.bob)).square.items, []);
});

test('校园成品只签发私有路径，认证在发布事务内失效时停止写入', async () => {
  const grants = [];
  const f = await campusFixture({
    processSquareImages: async (files, { userId, postId, schoolId }) => {
      assert.equal(schoolId, 'school-a');
      return files.map((_, index) => ['cloud://test.bucket/campus-media', userId, postId, index + '.jpg'].join('/'));
    },
    getPrivateMediaUrls: async files => {
      grants.push(files);
      return files.map(fileID => ({ fileID, tempFileURL: fileID.replace('cloud://test.bucket/', 'https://test.myqcloud.com/') + '?sign=temporary' }));
    },
  });
  const owner = [...f.users.values()].find(user => user.openid === f.alice.openid);
  const image = 'cloud://test.bucket/square-uploads/' + owner._id + '/photo.jpg';
  const post = (await f.publish('campus-media-request-01', { images: [image] })).square.post;
  assert.match(post.images[0], /^https:\/\/test\.myqcloud\.com\/campus-media\/.+\?sign=temporary$/);
  assert.equal(JSON.stringify(post).includes('square-uploads'), false);
  assert.equal(grants.length, 1);
  assert.equal((await f.call('getSquarePost', { campus: true, postId: post._id }, f.outsider)).code, 'POST_NOT_FOUND');
  assert.equal(grants.length, 1);
  const sameSchool = (await f.call('getSquarePost', { campus: true, postId: post._id }, f.bob)).square.post;
  assert.deepEqual(sameSchool.images, post.images);
  assert.equal(sameSchool.editableImages, undefined);
  const path = new URL(post.images[0]).pathname;
  assert.equal((await f.call('getCampusMedia', { path }, f.outsider)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('getCampusMedia', { path: path.replace('/0.jpg', '/1.jpg') }, f.bob)).code, 'POST_NOT_FOUND');
  assert.equal((await f.call('getCampusMedia', { path }, f.bob)).square.url, post.images[0]);
  f.hooks.beforeTransaction = () => { f.users.get(owner._id).schoolId = 'school-b'; };
  assert.equal((await f.publish('campus-media-request-02')).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.equal(f.squarePosts.size, 1);
});

test('校园主页列表、统计、置顶、媒体、搜索和浏览记录使用同一个可信学校范围', async () => {
  const f = await campusFixture({
    getPrivateMediaUrls: async files => files.map(fileID => ({
      fileID, tempFileURL: fileID.replace('cloud://test.bucket/', 'https://test.myqcloud.com/') + '?sign=test',
    })),
  });
  const alice = [...f.users.values()].find(user => user.openid === f.alice.openid);
  const scope = { scope: 'campus', schoolId: 'school-a' };
  const { square: { post } } = await f.publish('campus-profile-test-001', { content: '学校限定图文' });
  const { square: { post: quoted } } = await f.publish('campus-profile-test-002', { content: '引用学校限定图文', quotePostId: post._id });
  const publicPost = (await f.call('publishSquarePost', { post: { scope: 'square', requestId: 'public-profile-test-001', content: '学校限定关键词' } })).square.post;
  const stored = f.squarePosts.get(post._id);
  const base = 'cloud://test.bucket/campus-media/' + alice._id + '/' + post._id;
  Object.assign(stored, { hasImages: true, images: [base + '/photo.jpg'], media: [{ type: 'video', fileID: base + '/video.mp4', poster: base + '/photo.jpg' }] });
  const pin = (id, campus = false) => f.call('setSquareProfilePin', { postId: id, pinned: true, ...(campus ? { campus: true, schoolId: 'school-a' } : {}) });
  assert.equal((await pin(publicPost._id)).success, true);
  assert.equal((await pin(post._id, true)).success, true);
  assert.equal((await pin(quoted._id, true)).code, 'INVALID_POST');
  const profile = { profileAccountId: alice.accountId, postType: 'posts' };
  const creator = { ...scope, mine:true, postType:'all' };
  const own = (await f.call('listSquarePosts', creator)).square;
  assert.equal(own.mine,true);
  assert.equal(own.postType,'all');
  assert.deepEqual(own.items.map(row=>row._id).sort(),[post._id,quoted._id].sort());
  assert.deepEqual((await f.call('listSquarePosts',creator,f.bob)).square.items,[]);
  assert.equal((await f.call('listSquarePosts',creator,f.outsider)).code,'CAMPUS_SCHOOL_CHANGED');
  assert.equal((await f.call('listSquarePosts',creator,f.unverified)).code,'CAMPUS_SCHOOL_REQUIRED');
  assert.equal((await f.call('listSquarePosts', profile, f.bob)).square.pinnedPostId, publicPost._id);
  const sameSchool = await f.call('listSquarePosts', { ...profile, ...scope }, f.bob);
  assert.equal(sameSchool.square.pinnedPostId, post._id);
  assert.equal(sameSchool.square.allTotal, 2);
  assert.deepEqual((await f.call('listSquarePosts', { ...profile, scope: 'campus' }, f.outsider)).square.items, []);
  assert.deepEqual((await f.call('listSquarePosts', { ...profile, ...scope, postType: 'quotes' }, f.bob)).square.items.map(row => row._id), [quoted._id]);
  await f.call('setSquareReaction', { postId: post._id, campus: true, kind: 'like', active: true }, f.bob);
  const stats = await f.call('getSquarePublicProfile', { ...scope, accountId: alice.accountId }, f.bob);
  assert.equal(stats.square.profile.receivedLikes, 1);
  assert.equal(stats.square.profile.postCount, 2);
  assert.equal((await f.call('getSquarePublicProfile', { scope: 'campus', accountId: alice.accountId }, f.outsider)).square.profile.postCount, 0);
  for (const action of ['listSquareAlbum', 'listSquareVideos']) {
    const result = await f.call(action, { ...scope, profileAccountId: alice.accountId }, f.bob);
    assert.match(result.square.items[0].fileID, /^https:\/\//);
    assert.equal(result.square.items[0].scope, 'campus');
    assert.deepEqual((await f.call(action, { scope: 'campus', profileAccountId: alice.accountId }, f.outsider)).square.items, []);
  }
  const search = kind => f.call('searchSquareContent', { keyword: '学校限定', accountId: alice.accountId, kind }, f.bob);
  assert.deepEqual((await search('square')).square.items.map(row => row._id), [publicPost._id]);
  assert.deepEqual(new Set((await search('campus')).square.items.map(row => row._id)), new Set([post._id, quoted._id]));
  const visited = { ...scope, kind: 'visited' };
  assert.equal((await f.call('recordBrowsingHistory', { ...visited, targetId: post._id }, f.outsider)).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.equal((await f.call('recordBrowsingHistory', { ...visited, targetId: publicPost._id }, f.bob)).code, 'INVALID_HISTORY_TARGET');
  await f.call('recordBrowsingHistory', { ...visited, targetId: post._id }, f.bob);
  assert.deepEqual((await f.call('listBrowsingHistory', visited, f.bob)).browsingHistory.items, [post._id]);
  assert.deepEqual((await f.call('listBrowsingHistory', { kind: 'visited' }, f.bob)).browsingHistory.items, []);
  assert.deepEqual((await f.call('removeBrowsingHistory', { ...visited, targetIds: [post._id] }, f.bob)).browsingHistory.items, []);
  await f.call('deleteSquarePost', { postId: post._id, campus: true });
  assert.equal((await f.call('listSquarePosts', { ...profile, ...scope }, f.bob)).square.pinnedPostId, '');
  assert.equal((await f.call('listSquarePosts', profile, f.bob)).square.pinnedPostId, publicPost._id);
});

test('小萃可分别处理两校任务，主页按查看者学校过滤回复和原动态，拒绝串入异校上文', async () => {
  const contexts = [];
  const f = await campusFixture({ generateAI: async context => { contexts.push(context); return '已理解本条动态'; } });
  const official = await f.login(f.admin);
  f.accountIds.delete(official.accountId);
  f.accountIds.set(XIAOCUI_ACCOUNT_ID, { userId: official._id });
  Object.assign(f.users.get(official._id), { accountId: XIAOCUI_ACCOUNT_ID, officialVerified: true });
  const publish = (id, content, identity) => f.publish(id, { content }, identity).then(result => result.square.post);
  const first = await publish('campus-ai-a-post-001', '甲校活动说明', f.alice);
  const second = await publish('campus-ai-b-post-001', '乙校活动说明', f.outsider);
  const send = (postId, requestId, identity, replyToId) => f.call('publishSquareReply', { campus: true, post: {
    scope: 'square', postId, requestId, content: '请解释这条动态', askAI: true, ...(replyToId ? { replyToId } : {}),
  } }, identity).then(result => result.square.reply);
  const process = (postId, replyId, identity) => f.call('processSquareAIReply', { campus: true, postId, replyId }, identity);
  const a = await send(first._id, 'campus-ai-a-reply-001', f.alice);
  const b = await send(second._id, 'campus-ai-b-reply-001', f.outsider);
  const ra = (await process(first._id, a._id, f.alice)).square.reply;
  const rb = (await process(second._id, b._id, f.outsider)).square.reply;
  assert.deepEqual(contexts.map(context => context.post), ['甲校活动说明', '乙校活动说明']);
  assert.ok(contexts.every(context => !context.previous));
  for (const [reply, schoolId, postId] of [[ra, 'school-a', first._id], [rb, 'school-b', second._id]]) {
    const saved = f.squareReplyChildren.get(reply._id);
    assert.deepEqual([saved.authorId, saved.scope, saved.schoolId, saved.postId], [BOT_ID, 'campus', schoolId, postId]);
  }
  const profile = (identity, scope, schoolId) => f.call('listSquareOwnReplies', { profileAccountId: XIAOCUI_ACCOUNT_ID, scope, schoolId }, identity);
  const firstHistory = (await profile(f.bob, 'campus')).square.items;
  assert.deepEqual(firstHistory.map(row => row.postId), [first._id]);
  assert.equal(firstHistory[0].contextKind, 'post');
  assert.equal(firstHistory[0].context.content, '甲校活动说明');
  assert.deepEqual((await profile(f.outsider, 'campus')).square.items.map(row => row.postId), [second._id]);
  assert.equal((await profile(f.bob, 'campus', 'school-b')).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.equal((await profile(f.unverified, 'campus')).code, 'CAMPUS_SCHOOL_REQUIRED');
  assert.equal((await profile({ openid: '', env: 'test' }, 'campus')).success, false);
  assert.deepEqual((await profile(f.bob, 'square')).square.items, []);
  assert.equal((await f.call('getSquareReplyContext', { campus: true, postId: second._id, replyId: rb._id }, f.bob)).code, 'POST_NOT_FOUND');
  const nested = await send(first._id, 'campus-ai-a-reply-002', f.alice, a._id);
  f.squareReplyChildren.get(nested._id).replyToId = b._id;
  await process(first._id, nested._id, f.alice);
  assert.equal(contexts.length, 2);
});
