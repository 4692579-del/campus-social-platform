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
    this.setData({ user: users.getCachedUser(), replyFocus: false, keyboardHeight: 0 });
  },
  stopMenuEvent() {},
};
