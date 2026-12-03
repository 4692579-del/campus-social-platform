const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const { nav } = require('../../utils/post-view');
const { showGlassModal } = require('../../utils/glass-dialog');

const AGREEMENT_DOCS = {
  terms: {
    title: '服务协议',
    content: '欢迎使用校园生活（Cui）。使用微信登录后，你可以在动态广场发布、点赞、评论与收藏内容；校园圈及认证相关功能需完成学校身份认证。请遵守法律法规与社区规范，友善交流。',
  },
  privacy: {
    title: '隐私保护指引',
    content: '我们仅在提供账号登录、资料展示、动态互动与浏览记录同步所必需的范围内处理你的信息。你的认证材料仅用于审核校验，不会向其他用户公开展示。',
  },
};

Page({
  data: {
    navTop: 28,
    navButtonHeight: 32,
    navHeight: 72,
    agreed: false,
    agreementShaking: false,
    loading: false,
    error: '',
  },
  onLoad(options = {}) {
    nav(this);
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage || null;
    this._from = options.from || '';
    this._authVersion = 0;
  },
  onResize() {
    nav(this);
  },
  onUnload() {
    this._unloaded = true;
    this._authVersion = (this._authVersion || 0) + 1;
  },
  toggleAgreement() {
    if (this.data.loading || this._leaving) return;
    this.setData({ agreed: !this.data.agreed, agreementShaking: false, error: '' });
  },
  finishAgreementShake() {
    if (this.data.agreementShaking) this.setData({ agreementShaking: false });
  },
  openAgreementDoc(event) {
    const doc = AGREEMENT_DOCS[event?.currentTarget?.dataset?.doc];
    if (!doc) return;
    showGlassModal(this, {
      title: doc.title,
      content: doc.content,
      showCancel: false,
      confirmText: '我知道了',
      confirmTone: 'primary',
    });
  },
  leave(fallbackToHome = false) {
    if (this._leaving) return;
    this._leaving = true;
    const goHome = () => openTab({
      url: '/pages/home/index',
      fail: () => { this._leaving = false; },
    });
    if (fallbackToHome) {
      goHome();
      return;
    }
    wx.navigateBack({
      delta: 1,
      fail: goHome,
    });
  },
  async login() {
    if (this.data.loading || this._leaving) return;
    if (!this.data.agreed) {
      this.setData({ agreementShaking: true });
      wx.showToast({ title: '请先阅读并同意服务协议和隐私保护指引', icon: 'none' });
      return;
    }
    const version = this._authVersion || 0;
    this.setData({ loading: true, error: '' });
    try {
      const user = await users.login();
      if (this._unloaded || version !== (this._authVersion || 0)) return;
      if (!user || !user._id) throw new Error('登录信息读取失败，请重试');
      if (typeof this._returnPage?.onLoginPageSuccess === 'function') {
        this._returnPage.onLoginPageSuccess(user);
      } else if (typeof this._returnPage?.onLoggedIn === 'function') {
        this._returnPage.onLoggedIn(user);
      }
      wx.showToast({ title: '登录成功' });
      this.leave(false);
    } catch (error) {
      if (!this._unloaded && version === (this._authVersion || 0)) {
        this.setData({ error: error.message || '登录失败，请重试' });
      }
    } finally {
      if (!this._unloaded && version === (this._authVersion || 0)) {
        this.setData({ loading: false });
      }
    }
  },
  goBack() {
    if (this._leaving || this.data.loading) return;
    this._authVersion = (this._authVersion || 0) + 1;
    if (typeof this._returnPage?.onLoginPageCancel === 'function') {
      this._returnPage.onLoginPageCancel();
    }
    this.leave(this._from === 'profile');
  },
});
