const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { patchDisplay } = require('../miniprogram/utils/display-patch');

function device() {
  const storage = new Map(), files = new Set();
  const wx = {
    getStorageSync: key => structuredClone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key), cloud: {}, env: { USER_DATA_PATH: '/user' },
    getFileSystemManager: () => ({
      statSync: () => ({ size: 256 }), mkdirSync() {},
      copyFile({ destPath, success }) { files.add(destPath); success(); }, unlinkSync: name => files.delete(name),
      accessSync(name) { if (!files.has(name)) throw Error('missing'); },
    }),
  };
  let time = Date.now();
  function boot() {
    const modules = new Map(), app = { globalData: {} };
    function load(name) {
      if (name.startsWith('../utils/')) return require('../miniprogram/utils/' + path.basename(name));
      if (modules.has(name)) return modules.get(name);
      const scope = { wx, console: { error() {} }, getApp: () => app, module: { exports: {} }, require: load,
        Date: class extends Date { static now() { return time; } } };
      runSource(path.join(__dirname, '../miniprogram/services', name + '.js'), scope);
      modules.set(name, scope.module.exports);
      return scope.module.exports;
    }
    return load;
  }
  return { wx, files, boot, advance(ms) { time += ms; } };
}
const success = payload => ({ result: { success: true, ...payload } });
const post = { _id: 'p_' + 'a'.repeat(40), author: { accountId: '12345678' }, content: '缓存测试', liked: false, likeCount: 0 };
const feed = () => success({ square: { items: [post], nextOffset: 1, hasMore: false } });

test('冷启动从同一设备恢复本人资料和广场，断网保留已确认内容，退出和换号消除旧数据', async () => {
  const d = device();
  const first = d.boot();
  d.wx.cloud.callFunction = async ({ data }) => data.action === 'login' ? success({ user: { _id: 'a', nickname: '甲' } }) : feed();
  await first('./user').login();
  await first('./square').list();
  const cold = d.boot(), users = cold('./user'), square = cold('./square');
  let count = 0;
  d.wx.cloud.callFunction = async () => { count++; throw Error('offline'); };
  assert.equal(users.getCachedUser().nickname, '甲');
  assert.equal(square.cachedFeed().items[0].content, post.content);
  assert.equal(count, 0);
  await assert.rejects(users.restore({ force: false }));
  await assert.rejects(square.list());
  assert.equal(square.cachedFeed().items[0]._id, post._id);
  users.logout();
  d.wx.cloud.callFunction = async () => success({ user: { _id: 'b' } });
  await users.login();
  assert.equal(d.boot()('./square').cachedFeed(), null);
});

test('迟到的首屏不能把已确认的点赞写回旧值，保存失败保留上次确认结果，删除后冷启动不能恢复', async () => {
  const d = device(), load = d.boot(), square = load('./square');
  d.wx.cloud.callFunction = async () => success({ user: { _id: 'a' } });
  await load('./user').login();
  d.wx.cloud.callFunction = async () => feed();
  await square.list();
  let finish;
  d.wx.cloud.callFunction = ({ data }) => data.action === 'listSquarePosts' ? new Promise(resolve => { finish = resolve; }) :
    Promise.resolve(success({ square: { post: { ...post, liked: true, likeCount: 1 } } }));
  const late = square.list({ force: true });
  await square.react(post._id, 'like', true, post);
  finish(feed()); await late;
  assert.equal(d.boot()('./square').cachedFeed().items[0].liked, true);
  d.wx.cloud.callFunction = async () => { throw Error('offline'); };
  await assert.rejects(square.react(post._id, 'like', false, post));
  assert.equal(d.boot()('./square').cachedFeed().items[0].likeCount, 1);
  d.wx.cloud.callFunction = async () => success({ square: { deletedId: post._id } });
  await square.deletePost(post._id);
  assert.equal(d.boot()('./square').cachedFeed().items.length, 0);
});

test('展示快照容量和到期限制，拒绝签名地址，未变数据无视图更新', () => {
  const d = device(), cache = d.boot()('./display-cache');
  for (let i = 0; i < 130; i++) cache.write('a', 'g', String(i), { i }, 1000);
  assert.equal(cache.read('a', 'g', '0'), null);
  assert.equal(cache.read('b', 'g', '129'), null);
  assert.equal(cache.read('a', 'g', '129').i, 129);
  cache.write('a', 'g', 'private', { src: 'https://example.com/a?token=secret' });
  assert.equal(cache.read('a', 'g', 'private'), null);
  d.advance(1001);
  assert.equal(d.boot()('./display-cache').read('a', 'g', '129'), null);
  const updates = [], rows = [{ _id: 'p', images: ['image'], liked: false }];
  const view = { data: { rows }, setData: patch => updates.push(patch) };
  patchDisplay(view, { rows: structuredClone(rows) });
  patchDisplay(view, { rows: [{ ...rows[0], liked: true }] });
  assert.deepEqual(updates, [{ 'rows[0].liked': true }]);
});

test('头像并发仅下载一次，重启后使用同一文件，丢失时重取，清理时丢弃迟到下载', async () => {
  const d = device(), src = 'cloud://test.bucket/avatars/a/avatar.png', cache = d.boot()('./image-cache');
  let count = 0, finish;
  d.wx.cloud.downloadFile = () => { count++; return new Promise(resolve => { finish = () => resolve({ tempFilePath: '/temp/image' }); }); };
  const first = cache.resolve(src), second = cache.resolve(src);
  assert.equal(count, 1); finish();
  const saved = await first;
  assert.equal(await second, saved);
  const cold = d.boot()('./image-cache');
  assert.equal(await cold.resolve(src), saved); assert.equal(count, 1);
  d.files.delete(saved);
  const retry = cold.resolve(src);
  assert.equal(count, 2);
  cold.clear(); finish(); await assert.rejects(retry);
  assert.equal(cold.cached(src), '');
  assert.equal(cold.eligible('cloud://test.bucket/square-uploads/a/original.jpg'), false);
});

test('服务器撤销账号后，旧的慢请求不能恢复冷启动资料或动态', async () => {
  const d = device(), run = d.boot();
  d.wx.cloud.callFunction = async () => success({ user: { _id: 'a' } });
  await run('./user').login();
  d.wx.cloud.callFunction = async () => feed();
  await run('./square').list();
  const cold = d.boot(), square = cold('./square'), users = cold('./user');
  assert.equal(square.cachedFeed().items.length, 1);
  let finish;
  d.wx.cloud.callFunction = ({ data }) => data.action === 'getProfile' ?
    Promise.resolve({ result: { success: false, code: 'ACCOUNT_DISABLED' } }) : new Promise(resolve => { finish = resolve; });
  const late = square.list();
  await assert.rejects(users.restore(), { code: 'ACCOUNT_DISABLED' });
  finish(feed());
  await assert.rejects(late, { code: 'SESSION_CHANGED' });
  assert.equal(d.boot()('./user').getCachedUser(), null);
  assert.equal(d.boot()('./square').cachedFeed(), null);
});

test('同一用户换头像时保留已解码的原图，连续替换时忽略过时下载和加载事件', async () => {
  let definition;
  const pending = new Map();
  const images = { eligible: () => true, cached: () => '', resolve: src => new Promise(resolve => pending.set(src, resolve)) };
  runSource('miniprogram/components/cached-photo/index.js', {
    require: () => images, Component: value => { definition = value; },
  });
  const base = 'cloud://test.bucket/avatars/a/';
  const photo = { ...definition.methods, data: { src: base + 'a.jpg', layers: [] },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent() {} };
  const load = id => photo.loaded({ currentTarget: { dataset: { id } }, detail: { width: 100, height: 100 } });
  definition.lifetimes.attached.call(photo);
  pending.get(photo.data.src)('local-a'); await Promise.resolve();
  load(photo.data.layers[0].id);
  for (const name of ['b.jpg', 'c.jpg']) { photo.data.src = base + name; photo.prepare(); }
  pending.get(base + 'b.jpg')('old'); await Promise.resolve();
  assert.equal(photo.data.layers[0].path, 'local-a');
  pending.get(base + 'c.jpg')('local-c'); await Promise.resolve();
  assert.deepEqual(Array.from(photo.data.layers, item => item.path), ['local-a', 'local-c']);
  load(photo.data.layers[0].id); assert.equal(photo.data.layers.length, 2);
  load(photo.data.layers[1].id); assert.deepEqual(Array.from(photo.data.layers, item => item.path), ['local-c']);
});

test('图片文件使用异步接口，20 张合并一次索引提交，清理不会被旧写入或下载覆盖', async () => {
  const paths = new Set(), writes = [], jobs = new Map();
  let folders = 0, jobId = 0, stored, downloads = 0, stat;
  const fs = {
    mkdir({ success }) { folders++; success(); },
    stat({ success }) { success({ stats: { size: 256 } }); },
    access({ path, success, fail }) { if (paths.has(path)) success(); else fail(); },
    copyFile({ destPath, success }) { paths.add(destPath); success(); },
    unlink({ filePath }) { paths.delete(filePath); },
  };
  const wx = {
    env: { USER_DATA_PATH: '/user' }, getFileSystemManager: () => fs,
    getStorageSync: () => stored, removeStorageSync() { stored = null; },
    setStorage({ data, complete }) { writes.push(() => { stored = data; complete(); }); },
    cloud: { async downloadFile() { downloads++; return { tempFilePath: '/tmp/image' }; } },
  };
  const cache = require('./helpers/vm-source').loadWxModule('services/image-cache.js', wx, {
    setTimeout(fn) { jobs.set(++jobId, fn); return jobId; }, clearTimeout(id) { jobs.delete(id); },
  });
  const urls = Array.from({ length: 20 }, (_, i) => 'cloud://test/square-media/u/post/' + i + '.png');
  const saved = await Promise.all(urls.map(url => cache.resolve(url)));
  assert.equal(folders, 1); assert.equal(downloads, 20); assert.equal(paths.size, 20);
  assert.equal(await cache.resolve(urls[0]), saved[0]); assert.equal(downloads, 20);
  assert.equal(jobs.size, 1);
  for (const fn of jobs.values()) fn();
  jobs.clear();
  assert.equal(writes.length, 1);
  paths.delete(saved[0]);
  await cache.resolve(urls[0]);
  assert.equal(downloads, 21);
  fs.stat = ({ success }) => { stat = success; };
  const pending = cache.resolve('cloud://test/avatars/u/other.jpg');
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  cache.clear(); writes.shift()();
  assert.equal(stored, null);
  stat({ stats: { size: 512 } });
  await assert.rejects(pending, { code: 'SESSION_CHANGED' });
  assert.equal(paths.size, 0); assert.equal(writes.length, 0);
});

test('内容图片使用外层可见性，不重复注册监听，进入视口才开始加载，往返不重复下载', async () => {
  let definition, starts = 0, observers = 0;
  const images = { eligible: () => true, resolve: async src => { starts++; return src; } };
  runSource('miniprogram/components/cached-photo/index.js', { require: () => images, Component: value => { definition = value; } });
  const photo = { ...definition.methods, data: { src: 'cloud://test/square-media/u/one.jpg', managed: true, lazyLoad: true, layers: [] },
    setData(patch) { Object.assign(this.data, patch); }, createIntersectionObserver() { observers++; } };
  definition.lifetimes.attached.call(photo); definition.lifetimes.ready.call(photo);
  assert.equal(observers, 0); assert.equal(starts, 0);
  for (const active of [true, false, true]) {
    photo.data.active = active;
    definition.observers.active.call(photo, active);
    await Promise.resolve();
  }
  assert.equal(starts, 1); assert.equal(photo.data.layers.length, 1);
  definition.lifetimes.detached.call(photo);
});
