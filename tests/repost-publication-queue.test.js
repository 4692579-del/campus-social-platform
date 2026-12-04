const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/services/publish-queue.js'), 'utf8'), context);
  const queue = context.module.exports;
  queue.onPublished(detail => published.push(detail));
  const payload = { userId: 'alice', sessionVersion: 1, requestId: 'repost-job-00000001', content: '', repostPostId: postId };
  assert.ok(queue.enqueuePostPublish(payload));
  assert.equal(queue.snapshot().label, '正在转发动态…');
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
