const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sections } = require('../miniprogram/pages/settings/content');
const dockMaterial = require('../miniprogram/utils/dock-transparency');

function fixture({ loggedIn = true, section = 'account', saveHours } = {}) {
  let user = loggedIn ? { _id: 'alice', nickname: '萃昵称', avatar: '/cui-avatar.png' } : null;
  let sessionVersion = 1;
  let logoutCount = 0;
  let definition;
  const confirmations = [];
  const toasts = [];
  const timers = new Map();
  let hours = 24;
  const users = {
    getCachedUser: () => user,
    getSessionVersion: () => sessionVersion,
    searchSessionKey: () => `${user?._id}:${sessionVersion}`,
    getCachedStoryVisibility: () => user ? hours : null,
    getStoryVisibility: () => Promise.resolve(users.getCachedStoryVisibility()),
    async setStoryVisibility(next) {
      const session = sessionVersion;
      if (saveHours) await saveHours(next);
      if (session !== sessionVersion) throw new Error('登录状态已变更');
      hours = next;
      return hours;
    },
    logout() { logoutCount++; user = null; sessionVersion++; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/settings/section.js'), 'utf8'), {
    Page: value => { definition = value; },
    setTimeout(callback, delay) { assert.equal(delay, 220); const key = {}; timers.set(key, callback); return key; },
    clearTimeout(key) { timers.delete(key); },
    wx: {
      showToast: value => toasts.push(value.title),
      getStorageSync(key) {
        assert.equal(key, 'dockBlur');
        return 11;
      },
      setStorageSync: () => assert.fail('设置页不应直接保存资料'),
      navigateBack: () => assert.fail('面板打开时返回键应先关闭面板'),
    },
    require(name) {
      if (name === './content') return { sections };
      if (name === '../../services/user') return users;
      if (name === '../../utils/dock-transparency') return dockMaterial;
      return { showGlassModal: () => new Promise(resolve => confirmations.push(resolve)), findDialog: () => null };
    },
  });
  const page = { ...definition, data: { ...definition.data }, setData(values) { Object.assign(this.data, values); } };
  page.onLoad({ id: section });
  page.onShow();
  return {
    page, confirmations, toasts, logoutCount: () => logoutCount,
    finishAnimations() { for (const callback of [...timers.values()]) callback(); },
    switchAccount() { user = { _id: 'bob' }; sessionVersion++; hours = 24; },
  };
}

test('账号设置的退出登录位于注销账号下方，防重复确认并在退出后停用', async () => {
  const f = fixture();
  assert.deepEqual(sections.account.groups.flatMap(group => group.items).slice(-2).map(item => item.title), ['注销账号', '退出登录']);
  const cancelled = f.page.logout();
  await f.page.logout();
  assert.equal(f.confirmations.length, 1);
  f.confirmations[0]({ confirm: false });
  await cancelled;
  assert.equal(f.logoutCount(), 0);
  assert.equal(f.page.data.canLogout, true);

  const confirmed = f.page.logout();
  f.confirmations[1]({ confirm: true });
  await confirmed;
  assert.equal(f.logoutCount(), 1);
  assert.equal(f.page.data.canLogout, false);
  assert.equal(f.page.data.confirmingLogout, false);
  assert.deepEqual(f.toasts, ['已退出登录']);
});

test('退出确认在隐藏、卸载或切换账号后失效', async () => {
  for (const action of ['hide', 'unload', 'switch']) {
    const f = fixture();
    const pending = f.page.logout();
    if (action === 'hide') f.page.onHide();
    if (action === 'unload') f.page.onUnload();
    if (action === 'switch') f.switchAccount();
    f.confirmations[0]({ confirm: true });
    await pending;
    assert.equal(f.logoutCount(), 0);
    assert.deepEqual(f.toasts, []);
  }
});

test('游客与其他设置页无法发起退出操作', async () => {
  for (const options of [{ loggedIn: false }, { section: 'privacy' }]) {
    const f = fixture(options);
    await f.page.logout();
    assert.equal(f.confirmations.length, 0);
  }
});

test('微信关联面板只展示关联状态，确认后播放收起动画', () => {
  const { page, finishAnimations } = fixture();
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/settings/section.wxml'), 'utf8');
  assert.match(template, /class="quote-options-title">微信账号<\/view>\s+<text class="wechat-binding-message">已关联当前微信账号<\/text>/);
  assert.match(template, /class="wechat-binding-confirm" bindtap="closeWechatBinding"/);
  assert.doesNotMatch(template, /chooseAvatar|<input|<form|form-type=/);

  page.openWechatBinding();
  const binding = page.data.wechatBinding;
  assert.equal(binding.glass, dockMaterial.glassMaterialStyle(11));
  assert.deepEqual(Object.keys(binding), ['glass']);
  page.closeWechatBinding();
  assert.equal(page.data.wechatBindingClosing, true);
  assert.equal(page.data.wechatBinding, binding);
  finishAnimations();
  assert.equal(page.data.wechatBinding, null);
  page.openWechatBinding();
  page.back();
  assert.equal(page.data.wechatBindingClosing, true);
});

test('微信关联面板仅在已登录的账号页打开，页面隐藏时复位', () => {
  const guest = fixture({ loggedIn: false });
  guest.page.openWechatBinding();
  assert.equal(guest.page.data.wechatBinding, null);
  const privacy = fixture({ section: 'privacy' });
  privacy.page.openWechatBinding();
  assert.equal(privacy.page.data.wechatBinding, null);

  const { page } = fixture();
  page.openWechatBinding();
  assert.ok(page.data.wechatBinding);
  page.onHide();
  assert.equal(page.data.wechatBinding, null);
  page.openWechatBinding();
  assert.equal(page.data.wechatBinding, null);
});

test('可见范围仅在隐私页打开，选择立即显示并平滑收起，重开时保留时长', async () => {
  const group = sections.privacy.groups.find(item => item.title === '荟萃时刻');
  assert.equal(group.items[0].title, '可见范围');
  assert.equal(group.description, '可见范围时长指单条荟萃时刻发布后自动隐藏的最晚期限。');
  const account = fixture();
  account.page.openStoryVisibility();
  assert.equal(account.page.data.storyVisibilityOpen, false);

  let finish;
  const { page, finishAnimations } = fixture({ section: 'privacy', saveHours: () => new Promise(resolve => { finish = resolve; }) });
  const choose = hours => page.chooseStoryVisibility({ currentTarget: { dataset: { hours } } });
  page.openStoryVisibility();
  assert.equal(page.data.storyVisibilityOpen, true);
  assert.equal(page.data.storyVisibilityGlass, dockMaterial.glassMaterialStyle(11));
  assert.deepEqual(Array.from(page.data.storyVisibilityOptions, option => option.label), ['24小时', '3天', '7天']);
  assert.equal(page.data.storyVisibilityHours, 24);
  await choose(120);
  assert.equal(page.data.storyVisibilityHours, 24);
  const saving = choose(168);
  assert.equal(page.data.storyVisibilityHours, 168);
  assert.equal(page.data.storyVisibilityLabel, '7天');
  assert.equal(page.data.storyVisibilityOpen, true);
  assert.equal(page.data.storyVisibilityClosing, true);
  finishAnimations();
  assert.equal(page.data.storyVisibilityOpen, false);
  finish();
  await saving;
  page.openStoryVisibility();
  assert.equal(page.data.storyVisibilityHours, 168);
  await choose(168);
  assert.equal(page.data.storyVisibilityClosing, true);
  page.onHide();
  assert.equal(page.data.storyVisibilityOpen, false);
});

test('保存失败保留原时长，旧账号的迟到回调不更新选项', async () => {
  const failed = fixture({ section: 'privacy', saveHours: async () => { throw new Error('保存失败'); } });
  const option = { currentTarget: { dataset: { hours: 72 } } };
  failed.page.openStoryVisibility();
  await failed.page.chooseStoryVisibility(option);
  assert.equal(failed.page.data.storyVisibilityHours, 24);
  assert.equal(failed.page.data.storyVisibilityClosing, true);
  assert.deepEqual(failed.toasts, ['保存失败']);

  let finish;
  const pending = fixture({ section: 'privacy', saveHours: () => new Promise(resolve => { finish = resolve; }) });
  pending.page.openStoryVisibility();
  const save = pending.page.chooseStoryVisibility(option);
  pending.switchAccount();
  pending.page.onHide();
  pending.page.onShow();
  finish();
  await save;
  assert.equal(pending.page.data.storyVisibilityHours, 24);
});
