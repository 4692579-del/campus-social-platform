function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const { nav } = require('../../utils/post-view');
const { showGlassModal } = require('../../utils/glass-dialog');
const ONBOARDING_URL = '/pages/onboarding/index?mode=production';
let onboardingPackage;

function loadOnboardingPackage() {
  if (typeof require.async !== 'function') return;
  if (!onboardingPackage) {
    // Load a small module from the onboarding package before routing away from the login page.
    onboardingPackage = require.async('../onboarding/components/liquid-glass-field/card-material.js').catch(error => {
      onboardingPackage = null;
      throw error;
    });
  }
  return onboardingPackage;
}

const AGREEMENT_DOCS = {
  terms: {
    title: '服务协议',
    content: '欢迎使用校园生活（Cui）。使用微信登录后，你可以在动态广场发布、点赞、评论与收藏内容；校园圈及认证相关功能需完成学校身份认证。请遵守法律法规与社区规范，友善交流。',
  },
  privacy: {
    title: '隐私保护指引',
    content: '我们在提供账号登录、账号安全、资料展示、动态互动与浏览记录同步所必需的范围内处理你的信息。绑定的 QQ 邮箱用于安全验证和通知，你的邮箱与认证材料不会向其他用户公开展示。',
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
    loadingMethod: '',
    openingOnboarding: false,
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
  onReady() {
    loadOnboardingPackage()?.catch(() => {});
  },
  onResize() {
    nav(this);
  },
  onShow() {
    if (this._onboardingCompleted) {
      this._onboardingCompleted = false;
      openTab({ url: '/pages/home/index', fail: () => { this._leaving = false; } });
      return;
    }
    if (this._pendingOnboarding && !users.isOnboardingLogin(this._pendingOnboarding)) {
      this._pendingOnboarding = null;
      this._leaving = false;
      if (this.data.openingOnboarding) this.setData({ openingOnboarding: false });
    }
    if (this._verifiedUser) {
      const user = this._verifiedUser;
      this._verifiedUser = null;
      this.continueLogin(user);
    }
  },
  onUnload() {
    this._unloaded = true;
    this._authVersion = (this._authVersion || 0) + 1;
    users.cancelOnboardingLogin(this._pendingOnboarding);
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
    if (this._pendingOnboarding) return this.openOnboarding(this._pendingOnboarding.user);
    if (!this.data.agreed) {
      this.setData({ agreementShaking: true });
      showAppToast({ title: '请先阅读并同意服务协议和隐私保护指引', icon: 'none' });
      return;
    }
    const version = this._authVersion || 0;
    this.setData({ loading: true, loadingMethod: 'wechat', error: '' });
    try {
      const user = await users.login({ deferSession: true, isCurrent: () => !this._unloaded && version === this._authVersion });
      if (this._unloaded || version !== (this._authVersion || 0)) return;
      if (!user || !user._id) throw new Error('登录信息读取失败，请重试');
      await this.continueLogin(user);
    } catch (error) {
      if (this._unloaded || version !== (this._authVersion || 0)) return;
      if (error.code === 'SECURITY_LOGIN_CHALLENGE') {
        this.openTwoStep('login');
      } else {
        this.setData({ error: error.message || '登录失败，请重试' });
      }
    } finally {
      if (!this._unloaded && version === (this._authVersion || 0)) {
        this.setData({ loading: false, loadingMethod: '' });
      }
    }
  },
  async loginWithEmail() {
    if (this.data.loading || this._leaving) return;
    if (this._pendingOnboarding) return this.openOnboarding(this._pendingOnboarding.user);
    if (!this.data.agreed) {
      this.setData({ agreementShaking: true });
      showAppToast({ title: '请先阅读并同意服务协议和隐私保护指引', icon: 'none' });
      return;
    }
    const version = this._authVersion || 0;
    this.setData({ loading: true, loadingMethod: 'email', error: '' });
    try {
      const challenge = await users.loginWithEmail({ deferSession: true, isCurrent: () => !this._unloaded && version === this._authVersion });
      if (this._unloaded || version !== (this._authVersion || 0)) return;
      if (!challenge?.token) throw new Error('无法发起邮箱登录，请重试');
      this.openTwoStep('emailLogin');
    } catch (error) {
      if (this._unloaded || version !== (this._authVersion || 0)) return;
      if (error.code === 'SECURITY_NO_EMAIL') {
        showAppToast({ title: '绑定邮箱后可使用', icon: 'none' });
      } else {
        this.setData({ error: error.message || '邮箱登录失败，请重试' });
      }
    } finally {
      if (!this._unloaded && version === (this._authVersion || 0)) {
        this.setData({ loading: false, loadingMethod: '' });
      }
    }
  },
  openTwoStep(mode = 'login') {
    wx.navigateTo({
      url: `/pages/account-security/verify?mode=${mode}`,
      events: { securityLoginSuccess: user => { this._verifiedUser = user; } },
      fail: () => {
        users.cancelLoginChallenge?.(users.getLoginChallenge?.());
        this.setData({ error: mode === 'emailLogin' ? '无法打开邮箱登录，请重试' : '无法打开两步验证，请重新登录' });
      },
    });
  },
  finishLogin(user) {
    if (this._unloaded || !user?._id) return;
    if (typeof this._returnPage?.onLoginPageSuccess === 'function') {
      this._returnPage.onLoginPageSuccess(user);
    } else if (typeof this._returnPage?.onLoggedIn === 'function') {
      this._returnPage.onLoggedIn(user);
    }
  },
  continueLogin(user) {
    if (this._unloaded || this._leaving) return;
    const pending = users.getOnboardingLogin();
    if (pending?.user._id === user?._id) return this.openOnboarding(user);
    if (!user?._id || users.getCachedUser()?._id !== user._id) {
      this.setData({ error: '登录状态已变更，请重新登录' });
      return;
    }
    this.finishLogin(user);
    this.leave(true);
  },
  async openOnboarding(user) {
    if (this._unloaded || this._leaving) return;
    const pending = users.getOnboardingLogin();
    if (!pending || pending.user._id !== user?._id) {
      this._pendingOnboarding = null;
      this.setData({ error: '登录状态已变更，请重新登录' });
      return;
    }
    this._pendingOnboarding = pending;
    this._leaving = true;
    this.setData({ openingOnboarding: true, error: '' });
    const isOpening = () => !this._unloaded && this._pendingOnboarding === pending;
    try {
      const packageReady = loadOnboardingPackage();
      if (packageReady) await packageReady;
    } catch (_) {
      if (isOpening()) {
        this._leaving = false;
        this.setData({ openingOnboarding: false, error: '引导暂时无法加载，请重试' });
      }
      return;
    }
    if (!isOpening()) return;
    if (!users.isOnboardingLogin(pending)) {
      this._pendingOnboarding = null;
      this._leaving = false;
      this.setData({ openingOnboarding: false, error: '登录状态已变更，请重新登录' });
      return;
    }
    wx.navigateTo({
      url: ONBOARDING_URL,
      events: {
        onboardingExit: () => {
          if (this._pendingOnboarding !== pending) return;
          this._pendingOnboarding = null;
          this._leaving = false;
          this.setData({ openingOnboarding: false });
        },
        onboardingLoginSuccess: user => {
          if (this._pendingOnboarding !== pending) return;
          this._onboardingCompleted = true;
          this.finishLogin(user);
        },
      },
      success: () => { if (isOpening()) this.setData({ openingOnboarding: false }); },
      fail: () => {
        if (!isOpening()) return;
        this._leaving = false;
        this.setData({ openingOnboarding: false, error: '新手引导打开失败，请点击登录按钮重试' });
      },
    });
  },
  goBack() {
    if (this._leaving || this.data.loading) return;
    this._authVersion = (this._authVersion || 0) + 1;
    users.cancelOnboardingLogin(this._pendingOnboarding);
    if (typeof this._returnPage?.onLoginPageCancel === 'function') {
      this._returnPage.onLoginPageCancel();
    }
    this.leave(this._from === 'profile');
  },
});
