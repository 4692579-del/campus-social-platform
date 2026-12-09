const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { fixture } = require('./helpers/certification-fixture');
const stories = require('../cloudfunctions/userServiceNode20/stories');
const config = require('../cloudfunctions/userServiceNode20/config.json');

test('时刻从发布时起采用当前账号保存的时长，重试和换设置不会改写旧时刻', async () => {
  const f = fixture({ processSquareImages: async (_, { userId, postId }) => [
    `cloud://test.bucket/square-media/${userId}/${postId}/image.jpg`,
  ] });
  const alice = await f.login();
  const bob = await f.login(f.bob);
  const read = identity => f.handle({ action: 'getStoryVisibility' }, identity);
  const set = hours => f.handle({ action: 'setStoryVisibility', hours, userId: bob._id }, f.alice);
  const publish = (requestId, identity, user) => f.handle({ action: 'publishStory', requestId,
    imageFileID: `cloud://test.bucket/square-uploads/${user._id}/photo.jpg`, expiresAt: 1, hours: 168 }, identity);
  assert.equal((await read(f.alice)).storyVisibilityHours, 24);
  assert.equal((await set('72')).code, 'INVALID_STORY');
  assert.equal((await set(72)).storyVisibilityHours, 72);
  const original = await publish('story-3-day', f.alice, alice);
  assert.equal(original.success, true, original.message);
  assert.equal(original.square.story.expiresAt - original.square.story.createdAt, 72 * 3600000);
  assert.equal((await set(168)).storyVisibilityHours, 168);
  assert.equal((await read(f.alice)).storyVisibilityHours, 168);
  const newer = await publish('story-7-day', f.alice, alice);
  assert.equal(newer.square.story.expiresAt - newer.square.story.createdAt, 168 * 3600000);
  assert.equal((await publish('story-3-day', f.alice, alice)).square.story.expiresAt, original.square.story.expiresAt);
  assert.equal((await read(f.bob)).storyVisibilityHours, 24);
  const other = await publish('story-default', f.bob, bob);
  assert.equal(other.square.story.expiresAt - other.square.story.createdAt, 24 * 3600000);
  assert.equal((await read(null)).code, 'UNAUTHENTICATED');
  f.users.get(alice._id).status = 'disabled';
  assert.equal((await set(24)).code, 'ACCOUNT_DISABLED');
});

test('到期时刻立即不可读取，批量清理只标记已到期的时刻且可重复执行', async () => {
  const f = fixture();
  const user = await f.login();
  const now = Date.now();
  const ids = Array.from({ length: 101 }, (_, index) => `st_${index.toString(16).padStart(40, '0')}`);
  const add = (_id, extra) => f.squarePosts.set(_id, { _id, scope: 'story', status: 'published', authorId: user._id,
    createdAt: now - 3600000, expiresAt: now, ...extra });
  for (const id of ids) add(id);
  add('live', { expiresAt: now + 3600000 });
  add('square', { scope: 'square' });
  add('removed', { status: 'deleted', deletedAt: now - 1000 });
  add('prepared', { status: 'video_prepared' });
  assert.equal((await f.handle({ action: 'listStoryViewers', storyId: ids[0] }, f.alice)).code, 'STORY_NOT_FOUND');
  assert.deepEqual((await f.handle({ action: 'listStories' }, f.alice)).square.groups[0].items.map(item => item._id), ['live']);
  assert.deepEqual(await stories.expireStories(f.db, now), { deleted: 101 });
  assert.deepEqual(await stories.expireStories(f.db, now + 1), { deleted: 0 });
  assert.ok(ids.every(id => f.squarePosts.get(id).status === 'deleted' && f.squarePosts.get(id).deletedAt === now));
  assert.equal(f.squarePosts.get('live').status, 'published');
  assert.equal(f.squarePosts.get('square').status, 'published');
  assert.equal(f.squarePosts.get('prepared').status, 'video_prepared');
  assert.equal(f.squarePosts.get('removed').deletedAt, now - 1000);
});

test('只有云定时触发上下文可调用到期删除，客户端伪造事件走普通鉴权', async () => {
  let context, cleaned = 0;
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../cloudfunctions/userServiceNode20/index'), 'utf8'), {
    exports: module.exports,
    require(name) {
      if (name === 'wx-server-sdk') return { init() {}, database() {}, getWXContext: () => context };
      if (name === './service') return { createUserService: () => (_, { openid }) => openid || 'UNAUTHENTICATED' };
      if (name === './stories') return { ...stories, expireStories: () => ++cleaned };
      return new Proxy({}, { get: () => () => {} });
    },
    process: { env: {} },
  });
  const timer = config.triggers[0];
  assert.equal(timer.name, stories.STORY_EXPIRY_TRIGGER);
  assert.equal(timer.type, 'timer');
  const event = { Type: 'Timer', TriggerName: timer.name, SOURCE: 'wx_trigger' };
  context = { SOURCE: 'wx_client', OPENID: 'alice' };
  assert.equal(await module.exports.main(event), 'alice');
  context = {};
  assert.equal(await module.exports.main(event), 'UNAUTHENTICATED');
  context = { SOURCE: 'wx_trigger' };
  await module.exports.main({ ...event, TriggerName: 'anotherTimer' });
  assert.equal(cleaned, 0);
  await module.exports.main(event);
  assert.equal(cleaned, 1);
});
