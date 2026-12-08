const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { loadPostActions, applyPageData, postMenuAnchor } = require('./helpers/post-actions-fixture');

const flush = () => new Promise(resolve => setImmediate(resolve));
const video = fileID => ({ fileID, type: 'video', width: 320, height: 180 });

function fixture(resolve = async file => 'https://example.test/' + file, previewMedia) {
  let definition;
  const requests = [], paused = [], playback = [];
  vm.runInNewContext(fs.readFileSync('miniprogram/components/square-post/index.js', 'utf8'), {
    Component: value => { definition = value; },
    require: name => name.endsWith('/post-images') ? {
      resolveVideoPlayback(file) { requests.push(file); return resolve(file); },
      previewMedia,
    } : require('../miniprogram/utils/' + name.split('/').pop()),
    wx: { createVideoContext: (id, component) => ({
      pause() { paused.push({ id, component }); },
      seek(time) { playback.push({ id, time }); },
      play() { playback.push({ id, play: true }); },
    }) },
  });
  function card(media, enabled = true, { detail = false, homeFeed = enabled && !detail } = {}) {
    const observers = [];
    const c = {
      ...definition.methods,
      data: { ...structuredClone(definition.data), detail, homeFeed, feedVideoEnabled: enabled },
      setData(values, done) {
        for (const [path, value] of Object.entries(values)) {
          const [field, key] = path.split('.');
          if (key) this.data[field][key] = value;
          else this.data[field] = value;
        }
        done?.();
      },
      createIntersectionObserver() {
        const observer = {
          relativeToViewport() { return this; },
          observe(selector, callback) { assert.equal(selector, '.post-image-gallery'); this.emit = callback; },
          disconnect() { this.disconnected = true; },
        };
        observers.push(observer);
        return observer;
      },
    };
    c.syncMedia({ media });
    definition.lifetimes.ready.call(c);
    return {
      c, observers, see: (ratio, rects) => observers.at(-1).emit({ intersectionRatio: ratio, ...rects }),
      hide: () => definition.pageLifetimes.hide.call(c),
      show: () => definition.pageLifetimes.show.call(c),
      detach: () => definition.lifetimes.detached.call(c),
      enable(value) { c.data.feedVideoEnabled = value; definition.observers.feedVideoEnabled.call(c); },
      event(detail = {}, token = c.data.feedVideo.token) { return { currentTarget: { dataset: { token } }, detail }; },
    };
  }
  return { card, requests, paused, playback };
}

test('首页视频在视野内单条循环，滑出暂停，返回后从本轮的最近进度续播', async () => {
  const f = fixture();
  const a = f.card([video('a')]), b = f.card([video('b')]);
  a.see(.3);
  await flush();
  assert.deepEqual(f.requests, []);
  a.see(.8);
  b.see(.7);
  await flush();
  assert.equal(a.c.data.feedVideo.src, 'https://example.test/a');
  assert.equal(b.c.data.feedVideo, null);
  const first = a.event({ currentTime: 9 });
  a.c.feedVideoTime(first);
  a.c.feedVideoTime(a.event({ currentTime: 1 }));
  assert.equal(a.c.data.feedVideo.file, 'a');
  assert.equal(b.c.data.feedVideo, null);
  a.see(.2, { boundingClientRect: { height: 200 }, intersectionRect: { height: 40 } });
  await flush();
  assert.equal(f.paused[0].component, a.c);
  assert.equal(b.c.data.feedVideo.file, 'b');
  a.see(.7);
  b.see(0);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 1);
  a.c.feedVideoTime(first);
  a.see(0);
  a.see(.7);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 1);
  assert.deepEqual(f.requests, ['a', 'b', 'a', 'a']);
});

test('首页动态菜单和各底部面板开合时保留播放器、进度和列表滚动拦截', async () => {
  const markup = fs.readFileSync('miniprogram/pages/home/panel.wxml', 'utf8');
  const playback = new vm.Script(markup.match(/\bvideoEnabled:\s*([^}]+)\s*}}/)[1]);
  const scrolling = new vm.Script(markup.match(/\bscroll-y="{{([^}]+)}}"/)[1]);
  const state = { homeActive: true, activeTab: 'square', tab: { key: 'square' }, menuOpen: false,
    authorMenu: null, postPopover: null, unfollowTarget: null, commentPostId: '', composerOpen: false,
    quoteOptions: null, storyViewerMode: '', loginSheetOpen: false, authChecking: false };
  const user = { _id: 'user', accountId: '12345678' };
  const post = { _id: 'p_' + 'a'.repeat(40), author: { accountId: user.accountId } };
  const page = {
    ...loadPostActions({ getCachedUser: () => user, getSessionVersion: () => 0 }, { cachedPost: () => post }),
    data: { ...state, user, posts: [post] },
    setData(values) { applyPageData(this.data, values); },
  };
  const opening = page.managePost({ detail: { id: post._id, anchor: postMenuAnchor } });
  const postPopover = page.data.postPopover;
  page.closePostPopover(true);
  await opening;
  const f = fixture();
  const card = f.card([video('a')], playback.runInNewContext(state));
  card.see(.8);
  await flush();
  card.c.feedVideoTime(card.event({ currentTime: 3, duration: 30 }));
  const player = card.c.data.feedVideo;
  assert.equal(player.ready, true);

  let time = 3;
  const overlays = [{ menuOpen: true }, { authorMenu: { id: post._id } },
    { postPopover }, { postPopover: { ...postPopover, closing: true } },
    { quoteOptions: { postId: 'a' } }, { commentPostId: 'a' }, { composerOpen: true }];
  for (const overlay of overlays) {
    for (const next of [{ ...state, ...overlay }, state]) {
      card.enable(playback.runInNewContext(next));
      if (next.menuOpen) {
        card.see(.26, { boundingClientRect: { height: 200 }, intersectionRect: { height: 160 } });
      } else {
        card.see(.8);
      }
      await flush();
      assert.equal(scrolling.runInNewContext(next), next === state);
      assert.equal(card.c.data.feedVideo, player);
      card.c.feedVideoTime(card.event({ currentTime: ++time, duration: 30 }));
      assert.equal(card.c._feedVideoHistory.get('a'), time);
    }
  }
  assert.deepEqual(f.requests, ['a']);
  assert.deepEqual(f.paused, []);
  assert.equal(card.observers.length, 1);
  assert.equal(playback.runInNewContext({ ...state, menuOpen: true, loginSheetOpen: true }), false);
  assert.equal(playback.runInNewContext({ ...state, activeTab: 'following' }), false);
  card.enable(playback.runInNewContext({ ...state, homeActive: false }));
  assert.equal(card.c.data.feedVideo, null);
  assert.equal(f.paused.length, 1);
});

test('首页关注流在取关确认打开、取消和关闭时继续原位播放', async () => {
  const markup = fs.readFileSync('miniprogram/pages/home/panel.wxml', 'utf8');
  const playback = new vm.Script(markup.match(/\bvideoEnabled:\s*([^}]+)\s*}}/)[1]);
  const state = { homeActive: true, activeTab: 'following', tab: { key: 'following' }, postPopover: null,
    unfollowTarget: null, unfollowClosing: false, storyViewerMode: '', loginSheetOpen: false, authChecking: false };
  const f = fixture();
  const card = f.card([video('a')], playback.runInNewContext(state));
  card.see(.8);
  await flush();
  card.c.feedVideoTime(card.event({ currentTime: 3, duration: 30 }));
  const player = card.c.data.feedVideo;
  const unfollowTarget = { accountId: '87654321' };

  let time = 3;
  for (const overlay of [{ unfollowTarget }, { unfollowTarget, unfollowClosing: true }, {}]) {
    card.enable(playback.runInNewContext({ ...state, ...overlay }));
    assert.equal(card.c.data.feedVideo, player);
    card.c.feedVideoTime(card.event({ currentTime: ++time, duration: 30 }));
    assert.equal(card.c._feedVideoHistory.get('a'), time);
  }
  assert.deepEqual(f.requests, ['a']);
  assert.deepEqual(f.paused, []);
  assert.deepEqual(f.playback, []);
  assert.equal(card.observers.length, 1);
});

test('详情和个人主页的动态菜单开合保留播放器，其他菜单仍按原规则停播', async () => {
  const common = { postPopover: null, quoteOptions: null, loginSheetOpen: false, composerOpen: false, unfollowTarget: null };
  const profile = { profileUser: { officialVerified: true }, item: { _id: 'a' }, selectedContent: 'posts', postScope: 'square',
    profileUnavailable: false, menuOpen: false, authChecking: false, commentPostId: '', postRemoval: {} };
  for (const [page, extra, detail] of [['square-detail', { loginLoading: false }, true], ['profile', profile, false]]) {
    const markup = fs.readFileSync(`miniprogram/pages/${page}/index.wxml`, 'utf8');
    const playback = new vm.Script(markup.match(/\bfeed-video-enabled="{{([^}]+)}}"/)[1]);
    const state = { ...common, ...extra };
    const f = fixture();
    const card = f.card([video('a')], playback.runInNewContext(state), { detail, homeFeed: false });
    card.see(.8);
    await flush();
    const player = card.c.data.feedVideo;
    assert.equal(player.file, 'a');
    for (const postPopover of [{ kind: 'post-actions' }, { kind: 'post-actions', closing: true }, null]) {
      card.enable(playback.runInNewContext({ ...state, postPopover }));
      assert.equal(card.c.data.feedVideo, player);
    }
    assert.deepEqual(f.requests, ['a']);
    assert.deepEqual(f.paused, []);
    card.enable(playback.runInNewContext({ ...state, postPopover: { kind: 'posts' } }));
    assert.equal(card.c.data.feedVideo, null);
    assert.equal(f.paused.length, 1);
  }
});

test('混排动态只播当前视频，停用自动播放或返回后重新判断视野，旧回调无效', async () => {
  const pending = [];
  const f = fixture(file => new Promise(resolve => pending.push(() => resolve('https://example.test/' + file))));
  const a = f.card([{ fileID: 'image', type: 'image' }, video('video')]);
  a.see(.8);
  await flush();
  assert.deepEqual(f.requests, []);
  a.c.mediaScrolled({ detail: { scrollLeft: 130, scrollWidth: 500 } });
  await flush();
  a.enable(false);
  pending[0]();
  await flush();
  assert.equal(a.c.data.feedVideo, null);
  assert.equal(a.c.data.imageIndex, 1);
  a.enable(true);
  a.see(.8);
  await flush();
  pending[1]();
  await flush();
  assert.equal(a.c.data.feedVideo.file, 'video');
  a.hide();
  assert.equal(a.c.data.feedVideo, null);
  const oldObserver = a.observers.at(-1);
  a.show();
  oldObserver.emit({ intersectionRatio: .8 });
  await flush();
  assert.equal(pending.length, 2);
  a.see(.8);
  await flush();
  a.detach();
  const detachedState = { ...a.c.data.feedVideo };
  pending[2]();
  await flush();
  assert.equal(a.c._feedVideoTicket, null);
  assert.deepEqual({ ...a.c.data.feedVideo }, detachedState);
  assert.equal(f.card([video('detail')], false).observers.length, 0);
});

test('当前视频加载失败时恢复封面并允许下一条播放', async () => {
  const f = fixture();
  const a = f.card([video('a')]), b = f.card([video('b')]), c = f.card([video('c')]);
  a.see(.9);
  b.see(.8);
  c.see(.7);
  await flush();
  a.c.feedVideoError(a.event());
  await flush();
  assert.equal(a.c.data.feedVideo, null);
  assert.equal(b.c.data.feedVideo.file, 'b');
  b.c.feedVideoError(b.event());
  await flush();
  assert.equal(b.c.data.feedVideo, null);
  assert.equal(c.c.data.feedVideo.file, 'c');
  assert.deepEqual(f.requests, ['a', 'b', 'c']);
});

test('旧视频首次解码同步真实比例，停止后的元数据不会再修改画框', async () => {
  const f = fixture();
  const a = f.card([{ fileID: 'legacy-video-metadata', type: 'video' }]);
  a.see(.8);
  await flush();
  const files = a.c.data.imageFiles, token = a.c.data.feedVideo.token;
  assert.equal(a.c.data.feedVideo.surfaceStyle, '');
  a.c.feedVideoMetadata(a.event({ width: 1920, height: 1080 }, token - 1));
  assert.equal(a.c.data.galleryHeight, 451.5);
  a.c.feedVideoMetadata(a.event({ width: 1920, height: 1080 }));
  assert.equal(a.c.data.galleryHeight, 338.63);
  assert.equal(a.c.data.feedVideo.surfaceStyle, 'width:100%;height:100%;');
  assert.equal(a.c.data.imageFiles, files);
  a.hide();
  a.c.feedVideoMetadata(a.event({ width: 1080, height: 1920 }, token));
  assert.equal(a.c.data.galleryHeight, 338.63);
  assert.equal(a.c.data.feedVideo, null);
});

test('首页未播放时只显示封面，循环由结束事件处理，播放器隐藏播放控件', () => {
  const markup = fs.readFileSync('miniprogram/components/square-post/index.wxml', 'utf8');
  const template = markup.match(/<template name="post-video">([\s\S]*?)<\/template>/)[1];
  const player = template.match(/<video\b[\s\S]*?\/>/)[0];
  assert.match(player, /loop="{{false}}"/);
  assert.match(player, /bindended="feedVideoEnded"/);
  for (const attribute of ['controls', 'show-play-btn', 'show-center-play-btn']) {
    assert.ok(player.includes(`${attribute}="{{false}}"`));
  }
  assert.match(template, /wx:if="{{!homeFeed && \(!feedVideo \|\| feedVideo.file !== item.fileID\)}}" class="post-play-badge"/);
  const uses = markup.match(/is="post-video"[^>]+/g);
  assert.equal(uses.length, 2);
  assert.ok(uses.every(use => use.includes('homeFeed: homeFeed')));
  const strip = markup.match(/<scroll-view wx:if="{{mediaStrip}}"[\s\S]*?<\/scroll-view>/)[0];
  assert.match(strip, /bindscroll="mediaScrolled"/);
  assert.match(strip, /width: {{photoFrames\[index\]\.widthRpx}}rpx/);
  assert.match(strip, /is="post-video"/);
});

test('从断点续播到结尾后跳回第0秒，片尾回调和旧播放器不能把续播点拉回结尾', async () => {
  const f = fixture();
  const a = f.card([video('a')]);
  a.see(.8);
  await flush();
  a.c.feedVideoTime(a.event({ currentTime: 6, duration: 10 }));
  a.see(0);
  a.see(.8);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 6);
  const ended = a.event();
  const playerId = 'feed-video-' + a.c.data.feedVideo.token;
  a.c.feedVideoTime(a.event({ currentTime: 9.8, duration: 10 }));
  a.c.feedVideoEnded(ended);
  a.c.feedVideoEnded(ended);
  a.c.feedVideoTime(a.event({ currentTime: 10, duration: 10 }));
  assert.deepEqual(f.playback, [{ id: playerId, time: 0 }, { id: playerId, play: true }]);
  a.c.feedVideoTime(a.event({ currentTime: .3, duration: 10 }));
  a.c.feedVideoTime(a.event({ currentTime: 9.9, duration: 10 }));
  a.c.feedVideoEnded(ended);
  assert.deepEqual(f.playback.slice(2), [{ id: playerId, time: 0 }, { id: playerId, play: true }]);
  a.see(0);
  a.see(.8);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 0);
  a.c.feedVideoEnded(ended);
  a.c.feedVideoTime(a.event({ currentTime: 9.2, duration: 10 }));
  a.see(0);
  a.see(.8);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 0);
  assert.equal(f.playback.length, 4);
});

test('详情页在视频进入视野时原位播放，隐藏或被面板遮挡时暂停', async () => {
  const f = fixture();
  const detail = f.card([video('detail')], true, { detail: true });
  detail.see(.1);
  await flush();
  assert.deepEqual(f.requests, []);
  detail.see(.4);
  await flush();
  assert.equal(detail.c.data.feedVideo.file, 'detail');
  detail.enable(false);
  assert.equal(detail.c.data.feedVideo, null);
  assert.equal(f.paused[0].component, detail.c);
  detail.enable(true);
  detail.see(.4);
  await flush();
  assert.equal(detail.c.data.feedVideo.file, 'detail');
  detail.hide();
  assert.equal(detail.c.data.feedVideo, null);
  assert.equal(f.paused[1].component, detail.c);
});

test('官方主页可启用列表视频循环播放，切换标签后旧回调不能重启视频', async () => {
  const f = fixture();
  const profile = f.card([video('profile')], true, { homeFeed: false });
  profile.see(.8);
  await flush();
  const ended = profile.event();
  profile.c.feedVideoEnded(ended);
  assert.deepEqual(f.playback.map(event => event.time ?? event.play), [0, true]);
  profile.enable(false);
  profile.see(.8);
  profile.c.feedVideoEnded(ended);
  await flush();
  assert.equal(profile.c.data.feedVideo, null);
  assert.equal(f.playback.length, 2);
  profile.enable(true);
  profile.see(.8);
  await flush();
  assert.equal(profile.c.data.feedVideo.file, 'profile');
});

test('首页视频解析地址时开始显示加载动画，等待实际播放，旧事件不能提前露出新画面', async () => {
  const pending = [];
  const f = fixture(file => new Promise(resolve => pending.push(() => resolve('https://example.test/' + file))));
  const { c, see, event } = f.card([video('a')]);
  see(.8);
  await flush();
  assert.equal(c.data.feedVideo.ready, false);
  assert.equal(c.data.feedVideo.src, '');
  const first = event({ currentTime: .3 });
  pending[0]();
  await flush();
  assert.equal(c.data.feedVideo.ready, false);
  c.feedVideoTime(event({ currentTime: 0 }));
  assert.equal(c.data.feedVideo.ready, false);
  c.feedVideoTime(first);
  assert.equal(c.data.feedVideo.ready, true);
  see(0);
  assert.equal(c.data.feedVideo, null);
  see(.8);
  await flush();
  pending[1]();
  await flush();
  c.feedVideoTime(first);
  c.feedVideoTime(event({ currentTime: .3 }));
  assert.equal(c.data.feedVideo.ready, false);
  c.feedVideoTime(event({ currentTime: .6 }));
  assert.equal(c.data.feedVideo.ready, true);
});

test('点开视频预览等待火箭移除，预览后的首次续播不闪出火箭', async () => {
  let previewCount = 0;
  const f = fixture(undefined, async () => { previewCount++; });
  const { c, see, event } = f.card([video('a')]);
  see(.8);
  await flush();
  c.feedVideoTime(event({ currentTime: 4, duration: 30 }));
  const markup = fs.readFileSync('miniprogram/components/square-post/index.wxml', 'utf8');
  const condition = markup.match(/wx:if="{{([^}]+)}}"\s+class="video-loading/)[1];
  const showRocket = () => vm.runInNewContext(condition, { ...c.data, item: { fileID: 'a' } });
  assert.equal(showRocket(), true);

  const callbacks = [];
  const setData = c.setData.bind(c);
  c.setData = (values, done) => {
    setData(values);
    if (done) callbacks.push(done);
  };
  const opening = c.previewImage({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(previewCount, 0);
  assert.equal(showRocket(), false);
  while (callbacks.length) callbacks.shift()();
  await opening;
  await flush();
  assert.equal(previewCount, 1);
  assert.equal(c.data.feedVideo.start, 4);
  assert.equal(showRocket(), false);

  c.setData = setData;
  see(0);
  see(.8);
  await flush();
  assert.equal(showRocket(), true);
});

test('首页视频续播忽略 seek 前回退和亚帧抖动，可见状态停止时先盖回封面不闪加载圈再卸载', async () => {
  const f = fixture();
  const a = f.card([video('a')]);
  a.see(.8);
  await flush();
  a.c.feedVideoTime(a.event({ currentTime: 4, duration: 10 }));
  assert.equal(a.c.data.feedVideo.ready, true);

  // 模拟真实 WebView：setData 回调异步在封面落帧后执行
  const callbacks = [];
  const rawSetData = a.c.setData.bind(a.c);
  a.c.setData = (values, done) => {
    rawSetData(values);
    if (done) callbacks.push(done);
  };
  a.enable(false);
  // 第一阶段：立刻盖回封面并标记 stopping（避免闪出加载圈），尚未卸载或 pause
  assert.equal(a.c.data.feedVideo.ready, false);
  assert.equal(a.c.data.feedVideo.stopping, true);
  assert.equal(f.paused.length, 0);
  // 第二阶段：封面落帧后暂停并卸载播放器
  while (callbacks.length) callbacks.shift()();
  assert.equal(f.paused.length, 1);
  assert.equal(a.c.data.feedVideo, null);

  // 恢复原始同步 setData 后从 4 秒续播：seek 前 0.02s 或 4.02s 抖动均不掀开封面、不覆写进度
  a.c.setData = rawSetData;
  a.enable(true);
  a.see(.8);
  await flush();
  assert.equal(a.c.data.feedVideo.start, 4);
  a.c.feedVideoTime(a.event({ currentTime: 0.02, duration: 10 }));
  assert.equal(a.c._feedVideoHistory.get('a'), 4);
  a.c.feedVideoTime(a.event({ currentTime: 4.02, duration: 10 }));
  assert.equal(a.c.data.feedVideo.ready, false);
  a.c.feedVideoTime(a.event({ currentTime: 4.15, duration: 10 }));
  assert.equal(a.c.data.feedVideo.ready, true);
});
