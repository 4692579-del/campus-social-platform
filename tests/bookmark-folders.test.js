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
