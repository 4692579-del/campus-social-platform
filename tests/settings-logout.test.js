const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sections } = require('../miniprogram/pages/settings/content');

function fixture({ loggedIn = true, section = 'account' } = {}) {
  let user = loggedIn ? { _id: 'alice' } : null;
  let sessionVersion = 1;
  let logoutCount = 0;
  let definition;
  const confirmations = [];
  const toasts = [];
  const users = {
    getCachedUser: () => user,
    getSessionVersion: () => sessionVersion,
    logout() { logoutCount++; user = null; sessionVersion++; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/settings/section.js'), 'utf8'), {
    Page: value => { definition = value; },
    wx: { showToast: value => toasts.push(value.title) },
    require(name) {
      if (name === './content') return { sections };
      if (name === '../../services/user') return users;
      return { showGlassModal: () => new Promise(resolve => confirmations.push(resolve)), findDialog: () => null };
    },
  });
  const page = { ...definition, data: { ...definition.data }, setData(values) { Object.assign(this.data, values); } };
  page.onLoad({ id: section });
  page.onShow();
  return {
    page, confirmations, toasts, logoutCount: () => logoutCount,
    switchAccount() { user = { _id: 'bob' }; sessionVersion++; },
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
