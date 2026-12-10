const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('转发提交立即显示顶部进度，失败重试沿用请求标识且保留原草稿', async () => {
  const calls = [], published = [], removedDrafts = [];
  const timers = new Map();
  let timerId = 0, settle;
  const postId = 'p_' + 'a'.repeat(40);
  const repostId = 'p_' + 'b'.repeat(40);
  const dependencies = {
    './user': { getSessionVersion: () => 1 },
    './square': { publish(...args) { calls.push(args); return new Promise((resolve, reject) => { settle = { resolve, reject }; }); } },
    './post-images': {
      uploadPostMedia() { assert.fail('仅转发不得上传媒体'); },
      async discardUploads() {},
    },
    '../utils/cui-refresh-drawing': { CYCLE: 900, REFILL: 600 },
  };
  const context = {
    module: { exports: {} },
    require: name => dependencies[name],
    wx: { removeStorageSync: key => removedDrafts.push(key) },
    Date: { now: () => 1000 },
    setInterval: () => ++timerId,
    clearInterval() {},
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  };
  runSource(path.join(__dirname, '../miniprogram/services/publish-queue.js'), context);
  const queue = context.module.exports;
  queue.onPublished(detail => published.push(detail));
  const payload = { userId: 'alice', sessionVersion: 1, requestId: 'repost-job-00000001', content: '', repostPostId: postId };
  assert.ok(queue.enqueuePostPublish(payload));
  assert.equal(queue.snapshot().label, '正在转发动态');
  assert.equal(queue.snapshot().status, 'running');
  assert.deepEqual(calls.map(args => [args[1], args[6]]), [[payload.requestId, postId]]);
  assert.equal(queue.enqueuePostPublish(payload), '');
  assert.equal(queue.enqueueProfileSave({}), '');

  settle.reject(new Error('临时网络失败'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.snapshot().status, 'error');
  assert.equal(queue.snapshot().canRetry, true);
  queue.retryCurrent();
  assert.deepEqual(calls.map(args => [args[1], args[6]]), [[payload.requestId, postId], [payload.requestId, postId]]);
  settle.resolve({ _id: repostId });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(published.length, 0);
  for (let i = 0; i < 2; i++) {
    const [id, run] = timers.entries().next().value;
    timers.delete(id);
    run();
  }
  assert.equal(queue.snapshot().label, '转发成功');
  assert.equal(queue.snapshot().percent, 100);
  assert.equal(published[0].postId, repostId);
  assert.equal(published[0].reposted, true);
  assert.deepEqual(removedDrafts, []);
});

test('普通发帖、编辑与资料保存不能覆盖正在处理的任务', async () => {
  const calls = [], timers = new Map();
  const module = { exports: {} };
  let finish, nextTimer = 0;
  const save = label => {
    calls.push(label);
    return new Promise(resolve => { finish = resolve; });
  };
  const dependencies = {
    './user': { getSessionVersion: () => 1, updateProfile: () => save('profile') },
    './square': { publish: () => save('publish'), editPost: () => save('edit') },
    '../utils/cui-refresh-drawing': { CYCLE: 900, REFILL: 600 },
  };
  runSource(path.join(__dirname, '../miniprogram/services/publish-queue.js'), {
    module,
    require: name => dependencies[name],
    setInterval: () => ++nextTimer,
    clearInterval() {},
    setTimeout(run) { timers.set(++nextTimer, run); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
  });
  const queue = module.exports;
  const post = { userId: 'alice', sessionVersion: 1, requestId: 'post-job-00000001', content: '普通动态' };
  const profile = { userId: 'alice', sessionVersion: 1, profile: { nickname: 'Alice' } };
  const edit = { ...post, editingId: 'existing' };
  async function complete(value, label) {
    finish(value);
    await new Promise(setImmediate);
    const [cycleId, runCycle] = timers.entries().next().value;
    timers.delete(cycleId);
    runCycle();
    assert.equal(queue.snapshot().status, 'refilling');
    assert.equal(queue.enqueuePostPublish(edit), '');
    const [refillId, runRefill] = timers.entries().next().value;
    timers.delete(refillId);
    runRefill();
    assert.equal(queue.snapshot().label, label);
  }
  assert.ok(queue.enqueuePostPublish(post));
  assert.equal(queue.enqueuePostPublish(post), '');
  assert.equal(queue.enqueuePostPublish(edit), '');
  assert.equal(queue.enqueueProfileSave(profile), '');
  await complete({ _id: 'new-post' }, '发布成功');
  assert.ok(queue.enqueueProfileSave(profile));
  assert.equal(queue.enqueuePostPublish(post), '');
  await complete({ _id: 'alice' }, '资料已保存');
  assert.deepEqual(calls, ['publish', 'profile']);
});
