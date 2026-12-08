const users = require('../services/user');

let openingLoginPage = false;

function openLoginPage(options = {}) {
  if (typeof wx === 'undefined' || typeof wx.navigateTo !== 'function') return false;
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
  const top = pages[pages.length - 1];
  if (top && top.route === 'pages/login/index') return true;
  if (openingLoginPage) return true;
  openingLoginPage = true;
  const url = options.from ? `/pages/login/index?from=${encodeURIComponent(options.from)}` : '/pages/login/index';
  wx.navigateTo({
    url,
    complete: () => { openingLoginPage = false; },
  });
  return true;
}

module.exports = {
  openLoginPage,
  requestLogin(options = {}) {
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    openLoginPage(options);
    this.setData({ user: users.getCachedUser(), loginSheetOpen: false, loginError: '', replyFocus: false, keyboardHeight: 0 });
  },
  async login() {
    if (this.data.loginLoading) return;
    const version = this._authVersion || 0;
    const current = () => !this._unloaded && version === (this._authVersion || 0);
    const complete = user => {
      if (!current()) return;
      this.setData({ loginSheetOpen: false });
      if (this.onLoggedIn) this.onLoggedIn(user);
      else this.setData({ user });
    };
    this.setData({ loginLoading: true, loginError: '' });
    try {
      const user = await users.login();
      if (!user || !user._id) throw new Error('登录失败，请重试');
      complete(user);
    } catch (error) {
      if (!current()) return;
      if (error.code === 'SECURITY_LOGIN_CHALLENGE') {
        wx.navigateTo({
          url: '/pages/account-security/verify?mode=login',
          events: { securityLoginSuccess: complete },
          fail: () => {
            users.cancelLoginChallenge(users.getLoginChallenge());
            if (current()) this.setData({ loginError: '无法打开两步验证，请重新登录' });
          },
        });
      } else this.setData({ loginError: error.message });
    } finally {
      if (current()) this.setData({ loginLoading: false });
    }
  },
  cancelLogin() {
    this._authVersion = (this._authVersion || 0) + 1;
    users.logout();
    this.setData({ user: null, loginSheetOpen: false, loginLoading: false, loginError: '' });
  },
  stopMenuEvent() {},
};
