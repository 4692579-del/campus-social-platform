const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./helpers/certification-fixture');

test('收藏夹设为默认后接收新收藏，删除收藏夹保留原收藏并回到剩余默认夹', async () => {
  const f = fixture();
  const alice = await f.login();
  const bob = await f.login(f.bob);
  const call = (action, input, identity = f.alice) => f.handle({ action, ...input }, identity);
  const id = 'p_' + 'a'.repeat(40);
  f.squarePosts.set(id, { _id: id, scope: 'square', status: 'published', authorId: bob._id, content: '照片' });
  const initial = await call('listBookmarkFolders');
  assert.equal(initial.square.defaultFolderId, 'default');
  const created = await call('createBookmarkFolder', { name: '  校园  ' });
  assert.equal(created.success, true, created.message);
  const folderId = created.square.createdId;
  const renamed = await call('renameBookmarkFolder', { folderId, name: '校园风景' });
  assert.equal(renamed.square.folders.find(folder => folder.id === folderId).name, '校园风景');
  assert.equal((await call('setDefaultBookmarkFolder', { folderId })).square.defaultFolderId, folderId);
  assert.equal((await call('setSquareReaction', { postId: id, kind: 'bookmark', active: true })).square.post.bookmarked, true);
  const folders = await call('listBookmarkFolders');
  assert.deepEqual(folders.square.folders.map(folder => [folder.id, folder.count]), [[folderId, 1], ['default', 0]]);
  const alien = await call('listSquareBookmarkedPosts', { folderId, userId: alice._id }, f.bob);
  assert.equal(alien.code, 'FOLDER_NOT_FOUND');
  const removed = await call('deleteBookmarkFolder', { folderId });
  assert.equal(removed.success, true, removed.message);
  assert.deepEqual(removed.square.folders.map(folder => [folder.id, folder.count]), [['default', 1]]);
  const saved = await call('listSquareBookmarkedPosts', { folderId: 'default' });
  assert.deepEqual(saved.square.items.map(post => post._id), [id]);
  assert.equal((await call('deleteBookmarkFolder', { folderId: 'default' })).code, 'FOLDER_LAST');
});

test('并发创建收藏夹执行同一个上限，非法名称不落库', async () => {
  const f = fixture();
  await f.login();
  const create = name => f.handle({ action: 'createBookmarkFolder', name }, f.alice);
  assert.equal((await create('🌻'.repeat(17))).code, 'INVALID_FOLDER');
  const responses = await Promise.all(Array.from({ length: 6 }, (_, index) => create('收藏' + index)));
  assert.equal(responses.filter(result => result.success).length, 4);
  assert.deepEqual(responses.filter(result => !result.success).map(result => result.code), ['FOLDER_LIMIT', 'FOLDER_LIMIT']);
  const result = await f.handle({ action: 'listBookmarkFolders' }, f.alice);
  assert.equal(new Set(result.square.folders.map(folder => folder.id)).size, 5);
});

test('校园圈按真实账号和学校隔离收藏夹，事务内重新核验认证，广场数据独立', async () => {
  const f = fixture();
  const alice = await f.login();
  const bob = await f.login(f.bob);
  function school(user, schoolId) {
    const record = f.users.get(user._id);
    f.users.set(user._id, { ...record, schoolId, role: schoolId ? 'student' : 'user',
      certificationStatus: schoolId ? 'approved' : 'unverified' });
  }
  const call = (action, input = {}, identity = f.alice) => f.handle({ action, schoolId: 'a', ...input }, identity);
  assert.equal((await call('listCampusBookmarkFolders')).code, 'CAMPUS_SCHOOL_REQUIRED');
  school(alice, 'a');
  school(bob, 'a');
  const results = await Promise.all([call('listCampusBookmarkFolders'), call('listCampusBookmarkFolders')]);
  assert.ok(results.every(result => result.square.defaultFolderId === 'campus-default'));
  assert.equal(f.users.get(alice._id).campusBookmarkGroups.length, 1);
  const square = await call('createBookmarkFolder', { name: '广场专用' });
  const campus = await call('createCampusBookmarkFolder', { name: '校园专用' });
  const folderId = campus.square.createdId;
  assert.equal((await call('listCampusBookmarkedPosts', { folderId })).square.folderName, '校园专用');
  assert.equal((await call('listCampusBookmarkedPosts', { folderId, userId: alice._id }, f.bob)).code, 'FOLDER_NOT_FOUND');
  assert.equal((await call('deleteCampusBookmarkFolder', { folderId: square.square.createdId })).code, 'FOLDER_NOT_FOUND');
  assert.equal((await call('deleteBookmarkFolder', { folderId })).code, 'FOLDER_NOT_FOUND');
  school(alice, 'b');
  assert.equal((await call('listCampusBookmarkFolders')).code, 'CAMPUS_SCHOOL_CHANGED');
  assert.deepEqual((await call('listCampusBookmarkFolders', { schoolId: 'b' })).square.folders.map(folder => folder.id), ['campus-default']);
  school(alice, 'a');
  f.hooks.beforeTransaction = () => school(alice, '');
  assert.equal((await call('deleteCampusBookmarkFolder', { folderId })).code, 'CAMPUS_SCHOOL_REQUIRED');
  f.hooks.beforeTransaction = null;
  school(alice, 'a');
  const removed = await call('deleteCampusBookmarkFolder', { folderId });
  assert.deepEqual(removed.square.folders.map(folder => folder.id), ['campus-default']);
  assert.equal((await call('deleteCampusBookmarkFolder', { folderId: 'campus-default' })).code, 'FOLDER_LAST');
  assert.equal((await call('listBookmarkFolders')).square.folders[1].name, '广场专用');
});
