const { sections } = require('./content');
const users = require('../../services/user');
const { showGlassModal, findDialog } = require('../../utils/glass-dialog');

Page({
  data: { section: null, showLogout: false, canLogout: false, confirmingLogout: false },
  onLoad(options) {
    const id = options && options.id;
    if (Object.prototype.hasOwnProperty.call(sections, id)) {
      this.setData({ section: sections[id], showLogout: id === 'account' });
    }
  },
  onShow() {
    this._visible = true;
    if (this.data.showLogout) this.setData({ canLogout: Boolean(users.getCachedUser()), confirmingLogout: false });
  },
  onHide() {
    this._visible = false;
    if (!this._logoutRequest) return;
    this._logoutRequest = null;
    const dialog = findDialog(this);
    if (dialog) dialog.finish(false);
  },
  onUnload() {
    this._visible = false;
    this._logoutRequest = null;
  },
  async logout() {
    if (!this.data.showLogout || !this.data.canLogout || this._visible === false || this._logoutRequest || this._returning) return;
    const user = users.getCachedUser();
    if (!user) {
      this.setData({ canLogout: false });
      return;
    }
    const request = this._logoutRequest = {};
    const session = users.getSessionVersion();
    this.setData({ confirmingLogout: true });
    try {
      const result = await showGlassModal(this, {
        title: '退出登录', content: '退出后会保留你的账号和已保存的资料。',
        confirmText: '退出登录', confirmTone: 'danger',
      });
      if (!result.confirm || this._logoutRequest !== request || session !== users.getSessionVersion() ||
          users.getCachedUser()?._id !== user._id) return;
      users.logout();
      wx.showToast({ title: '已退出登录' });
    } catch {
      if (this._logoutRequest === request) wx.showToast({ title: '退出登录失败，请重试', icon: 'none' });
    } finally {
      if (this._logoutRequest === request) {
        this._logoutRequest = null;
        this.setData({ canLogout: Boolean(users.getCachedUser()), confirmingLogout: false });
      }
    }
  },
  back() {
    if (this._returning || this._logoutRequest) return;
    this._returning = true;
    wx.navigateBack({ fail: () => wx.redirectTo({
      url: '/pages/settings/index',
      fail: () => { this._returning = false; },
    }) });
  },
});
