function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { sections } = require('./content');
const users = require('../../services/user');
const { showGlassModal, findDialog } = require('../../utils/glass-dialog');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const { openLoginPage } = require('../../utils/login-gate');

const STORY_VISIBILITY_OPTIONS = [
  { hours: 24, label: '24小时' },
  { hours: 72, label: '3天' },
  { hours: 168, label: '7天' },
];
const SETTINGS_SHEET_CLOSE_MS = 220;

Page({
  data: {
    section: null, sectionId: '', showLogout: false, canLogout: false, confirmingLogout: false,
    storyVisibilityOpen: false, storyVisibilityClosing: false, storyVisibilityHours: null, storyVisibilityLabel: '',
    storyVisibilityGlass: '', storyVisibilityOptions: STORY_VISIBILITY_OPTIONS,
    wechatBinding: null, wechatBindingClosing: false,
    security: null, securityError: '', securityLoading: false, savingNotices: false,
    emailBindOpen: false, emailBindMode: 'bind', emailBindCurrentEmail: '',
  },
  onLoad(options) {
    const id = options && options.id;
    if (Object.prototype.hasOwnProperty.call(sections, id)) {
      const account = id === 'account';
      const user = account ? users.getCachedUser() : null;
      const security = user ? users.getCachedAccountSecurity?.() || null : null;
      if (account) this._securityOwner = user?._id;
      this.setData({ section: sections[id], sectionId: id, showLogout: account,
        ...(account ? { canLogout: Boolean(user), security, securityLoading: Boolean(user && !security) } : {}) });
      if (id === 'privacy') this.showStoryVisibility(users.getCachedStoryVisibility());
    }
  },
  onShow() {
    this._visible = true;
    if (this.data.showLogout) {
      this.setData({ canLogout: Boolean(users.getCachedUser()), confirmingLogout: false, savingNotices: false });
      if (typeof users.securityRequest === 'function') this.loadSecurity();
    }
    if (this.data.sectionId === 'privacy') {
      const session = users.searchSessionKey();
      if (this._storyVisibilityRequest?.session !== session) this._storyVisibilityRequest = null;
      this.showStoryVisibility(users.getCachedStoryVisibility());
      users.getStoryVisibility().then(() => {
        if (this._visible && session === users.searchSessionKey()) this.showStoryVisibility(users.getCachedStoryVisibility());
      }).catch(() => { /* 读取失败时保留当前展示。 */ });
    }
  },
  onHide() {
    this._visible = false;
    this.finishStoryVisibilityClose();
    if (this.data.wechatBinding) this.finishWechatBindingClose();
    if (!this._logoutRequest) return;
    this._logoutRequest = null;
    const dialog = findDialog(this);
    if (dialog) dialog.finish(false);
  },
  async loadSecurity(event) {
    const cached = users.getCachedUser();
    const settings = users.getCachedAccountSecurity?.();
    if (this._securityOwner !== cached?._id || (settings && settings !== this.data.security)) {
      const accountChanged = this._securityOwner && this._securityOwner !== cached?._id;
      this.setData({ security: settings || null, securityError: '', ...(accountChanged ? { emailBindOpen: false } : {}) });
    }
    this._securityOwner = cached?._id;
    if (!this.data.security) this.setData({ securityLoading: true });
    const pending = this._securityRead = {};
    try {
      const user = cached || await users.restore({ force: false });
      if (!this._visible || pending !== this._securityRead) return;
      this.setData({ canLogout: Boolean(user), ...(!user ? { emailBindOpen: false } : {}) });
      if (!user) return;
      const settings = await users.getAccountSecurity({ force: Boolean(event) });
      if (!this._visible || pending !== this._securityRead || user._id !== users.getCachedUser()?._id) return;
      this._securityOwner = user._id;
      this.setData({ security: settings, securityError: '' });
    } catch (error) {
      if (this._visible && pending === this._securityRead) {
        const loggedIn = Boolean(users.getCachedUser());
        this.setData({ securityError: error.message, canLogout: loggedIn, ...(!loggedIn ? { security: null } : {}) });
      }
    } finally {
      if (this._visible && pending === this._securityRead) this.setData({ securityLoading: false });
    }
  },
  goToSecurity(mode) { wx.navigateTo({ url: `/pages/account-security/verify?mode=${mode}` }); },
  async openSecurity(event) {
    const action = event.currentTarget.dataset.action;
    if (!this.data.canLogout) { openLoginPage(); return; }
    const settings = this.data.security;
    if (!settings) {
      if (this.data.securityLoading) showAppToast({ title: '正在读取账号设置', icon: 'none' });
      return;
    }
    if (this._securityNavigation || this.data.savingNotices || this.data.emailBindOpen || this.data.wechatBinding) return;
    if (!settings.mailReady) {
      showAppToast({ title: '邮件服务暂不可用', icon: 'none' });
      return;
    }
    this._securityNavigation = true;
    try {
      if (action === 'emailBinding') {
        if (!settings.maskedEmail) {
          this.setData({ emailBindMode: 'bind', emailBindCurrentEmail: '', emailBindOpen: true });
        } else {
          this.setData({
            emailBindMode: 'unbind',
            emailBindCurrentEmail: settings.maskedEmail,
            emailBindOpen: true,
          });
        }
      } else if (!settings.maskedEmail) {
        showAppToast({ title: '请先绑定 QQ 邮箱', icon: 'none' });
      } else if (action === 'loginTwoStep') {
        this.setData({
          emailBindMode: settings.twoStep ? 'disableTwoStep' : 'enableTwoStep',
          emailBindCurrentEmail: settings.maskedEmail,
          emailBindOpen: true,
        });
      } else if (action === 'recoverEmail') {
        this.setData({
          emailBindMode: 'recovery',
          emailBindCurrentEmail: settings.maskedEmail,
          emailBindOpen: true,
        });
      }
    } catch (_) { /* action sheet dismissed */ }
    finally { this._securityNavigation = false; }
  },
  onEmailBound(event) {
    const settings = event?.detail?.settings;
    if (settings && this._securityOwner === users.getCachedUser()?._id) {
      this.setData({ security: settings, securityError: '' });
    }
  },
  closeEmailBind() {
    if (this.data.emailBindOpen) this.setData({ emailBindOpen: false });
  },
  onEmailBindStateChange() {
    this.loadSecurity(true);
  },
  onEmailBindReauth() {
    if (this.data.emailBindOpen) this.setData({ emailBindOpen: false });
    openLoginPage();
  },
  onTwoStepSwitchChange() {
    this.openSecurity({ currentTarget: { dataset: { action: 'loginTwoStep' } } });
  },
  async setLoginNotices(event) {
    const settings = this.data.security;
    if (!settings?.maskedEmail || this.data.savingNotices) return;
    const owner = this._securityOwner;
    const previous = settings.loginNotices;
    this._securityRead = null;
    this.setData({ savingNotices: true, 'security.loginNotices': event.detail.value });
    try {
      const result = await users.securityRequest('updateAccountSecurity', { operation: 'loginNotices', enabled: event.detail.value });
      if (this._visible && users.getCachedUser()?._id === owner) this.setData({ security: result.settings, securityError: '' });
    } catch (error) {
      if (this._visible) this.setData({ securityError: error.message, 'security.loginNotices': previous });
    } finally {
      if (this._visible) this.setData({ savingNotices: false });
    }
  },
  onUnload() {
    this._visible = false;
    clearTimeout(this._storyVisibilityCloseTimer);
    clearTimeout(this._wechatBindingCloseTimer);
    this._logoutRequest = null;
    this._storyVisibilityRequest = null;
  },
  showStoryVisibility(hours, patch) {
    if (hours === this.data.storyVisibilityHours && !patch) return;
    const label = STORY_VISIBILITY_OPTIONS.find(option => option.hours === hours)?.label || '';
    this.setData({ storyVisibilityHours: hours, storyVisibilityLabel: label, ...patch });
  },
  openStoryVisibility() {
    if (this.data.sectionId !== 'privacy' || this._visible === false || this._returning || this.data.storyVisibilityOpen) return;
    this.setData({ storyVisibilityOpen: true, storyVisibilityGlass: readGlassMaterial(wx) });
  },
  async chooseStoryVisibility(event) {
    const hours = event?.currentTarget?.dataset?.hours;
    if (!this.data.storyVisibilityOpen || this.data.storyVisibilityClosing || this._visible === false ||
        !STORY_VISIBILITY_OPTIONS.some(option => option.hours === hours)) return;
    const changed = hours !== this.data.storyVisibilityHours;
    this.startStoryVisibilityClose(hours);
    if (!changed) return;

    const request = this._storyVisibilityRequest = { session: users.searchSessionKey() };
    const current = () => this._visible && request.session === users.searchSessionKey() && this._storyVisibilityRequest === request;
    try {
      await users.setStoryVisibility(hours);
    } catch (error) {
      if (current()) showAppToast({ title: error.message || '可见范围保存失败，请重试', icon: 'none' });
    } finally {
      if (current()) this.showStoryVisibility(users.getCachedStoryVisibility());
      if (this._storyVisibilityRequest === request) this._storyVisibilityRequest = null;
    }
  },
  closeStoryVisibility() {
    this.startStoryVisibilityClose(this.data.storyVisibilityHours);
  },
  startStoryVisibilityClose(hours) {
    if (!this.data.storyVisibilityOpen || this.data.storyVisibilityClosing) return;
    this.showStoryVisibility(hours, { storyVisibilityClosing: true });
    this._storyVisibilityCloseTimer = setTimeout(() => this.finishStoryVisibilityClose(), SETTINGS_SHEET_CLOSE_MS);
  },
  finishStoryVisibilityClose() {
    clearTimeout(this._storyVisibilityCloseTimer);
    this._storyVisibilityCloseTimer = null;
    if (this.data.storyVisibilityOpen) this.setData({ storyVisibilityOpen: false, storyVisibilityClosing: false });
  },
  openWechatBinding() {
    if (this.data.sectionId !== 'account' || this._visible === false || this._returning ||
        this.data.emailBindOpen || this.data.wechatBinding || this._logoutRequest) return;
    if (!users.getCachedUser()?._id) return;
    this.setData({ wechatBinding: { glass: readGlassMaterial(wx) } });
  },
  closeWechatBinding() {
    if (!this.data.wechatBinding || this.data.wechatBindingClosing) return;
    this.setData({ wechatBindingClosing: true });
    this._wechatBindingCloseTimer = setTimeout(() => this.finishWechatBindingClose(), SETTINGS_SHEET_CLOSE_MS);
  },
  finishWechatBindingClose() {
    clearTimeout(this._wechatBindingCloseTimer);
    this._wechatBindingCloseTimer = null;
    this.setData({ wechatBinding: null, wechatBindingClosing: false });
  },
  stopBackdropTouch() {},
  async logout() {
    if (!this.data.showLogout || !this.data.canLogout || this.data.wechatBinding ||
        this._visible === false || this._logoutRequest || this._returning) return;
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
      if (users.signOut) await users.signOut();
      else users.logout();
      if (this._logoutRequest !== request || !this._visible) return;
      this.setData({ security: null, securityError: '', emailBindOpen: false });
      showAppToast({ title: '已退出登录' });
    } catch {
      if (this._logoutRequest === request) showAppToast({ title: '退出登录失败，请重试', icon: 'none' });
    } finally {
      if (this._logoutRequest === request) {
        this._logoutRequest = null;
        this.setData({ canLogout: Boolean(users.getCachedUser()), confirmingLogout: false });
      }
    }
  },
  back() {
    if (this._returning || this._logoutRequest) return;
    if (this.data.wechatBinding) {
      this.closeWechatBinding();
      return;
    }
    if (this.data.emailBindOpen) {
      const sheet = this.selectComponent && this.selectComponent('#email-bind-sheet');
      if (sheet && typeof sheet.close === 'function') sheet.close();
      else this.setData({ emailBindOpen: false });
      return;
    }
    if (this.data.storyVisibilityOpen) {
      this.closeStoryVisibility();
      return;
    }
    this._returning = true;
    wx.navigateBack({ fail: () => wx.redirectTo({
      url: '/pages/settings/index',
      fail: () => { this._returning = false; },
    }) });
  },
});
