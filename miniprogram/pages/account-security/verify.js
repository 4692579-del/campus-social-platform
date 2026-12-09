const users = require('../../services/user');
const { openLoginPage } = require('../../utils/login-gate');

const supportedModes = new Set(['login', 'emailLogin', 'recovery']);

Page({
  data: { maskedEmail: '', error: '', loading: true, needsLogin: false,
    isLoginFlow: false, isEmailLoginFlow: false, isRecoveryFlow: false },
  onLoad(options = {}) {
    const mode = options.mode;
    const challenge = supportedModes.has(mode) ? users.getLoginChallenge() : null;
    if (!supportedModes.has(mode) || (mode !== 'recovery' && !challenge)) {
      wx.navigateBack({ fail: () => openLoginPage() });
      return;
    }
    this._mode = mode;
    this._challenge = challenge;
    this._hadChallenge = Boolean(this._challenge);
    this._version = users.getSessionVersion();
    this.setData({
      isLoginFlow: mode === 'login',
      isEmailLoginFlow: mode === 'emailLogin',
      isRecoveryFlow: mode === 'recovery',
      maskedEmail: this._challenge?.maskedEmail || users.getCachedAccountSecurity()?.maskedEmail || '',
      ...(this._challenge || mode === 'recovery' && users.getCachedUser() ? { loading: false } : {}),
    });
  },
  async onShow() {
    this._visible = true;
    if (!this._mode || this.data.needsLogin) return;
    const request = this._read = {};
    try {
      if (!this._challenge) await users.restore({ force: false });
      if (!this._visible || this._read !== request) return;
      if (!this._challenge && (this._mode === 'login' || this._mode === 'emailLogin' || !users.getCachedUser())) {
        this.setData({ loading: false, needsLogin: true, error: '请先通过微信登录' });
        return;
      }
      const valid = () => this._visible && this._read === request && users.getSessionVersion() === this._version;
      if (this._mode === 'recovery' && !this._challenge && !this.data.maskedEmail) {
        users.getAccountSecurity().then(settings => {
          if (valid() && settings?.maskedEmail) this.setData({ maskedEmail: settings.maskedEmail });
        }).catch(() => {});
      }
      if (valid()) this.setData({ loading: false, needsLogin: false, error: '' });
    } catch (error) {
      if (this._visible && this._read === request) this.setData({ loading: false, error: error.message, needsLogin: error.code === 'SECURITY_REAUTH_REQUIRED' });
    }
  },
  onHide() { this._visible = false; },
  onUnload() {
    this._visible = false;
    if (this._mode === 'login' || this._mode === 'emailLogin') users.cancelLoginChallenge(this._challenge);
  },
  onLoginTwoStepSuccess(event) {
    const user = event?.detail?.user;
    if (!user || !this._visible) return;
    this._challenge = null;
    this.getOpenerEventChannel?.()?.emit?.('securityLoginSuccess', user);
    wx.navigateBack();
  },
  onLoginTwoStepReauth() {
    if (!this._visible) return;
    users.cancelLoginChallenge?.(this._challenge);
    this._challenge = null;
    this.setData({ loading: false, needsLogin: true, error: '登录验证已过期，请重新使用微信登录' });
  },
  onRecoveryReauth() {
    if (!this._visible) return;
    if (this._challenge) {
      users.cancelLoginChallenge?.(this._challenge);
      this._challenge = null;
    }
    this.setData({
      loading: false,
      needsLogin: true,
      error: this._hadChallenge ? '登录验证已过期，请重新使用微信登录' : '登录状态已失效，请重新使用微信登录',
    });
  },
  onRecoveryStateChange() {
    if (!this._visible || this._challenge) return;
    users.getAccountSecurity({ force: true }).catch(() => {});
  },
  openRecovery() { wx.navigateTo({ url: '/pages/account-security/verify?mode=recovery' }); },
  retryLogin() {
    if (this._hadChallenge) {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const prevRoute = pages[pages.length - 2]?.route || '';
      const delta = this._mode === 'recovery' && prevRoute === 'pages/account-security/verify' ? 2 : 1;
      wx.navigateBack({ delta });
    } else openLoginPage();
  },
  back() {
    if ((this.data.isLoginFlow || this.data.isEmailLoginFlow || this.data.isRecoveryFlow) && !this.data.needsLogin) {
      const sheetId = this.data.isRecoveryFlow ? '#recovery-sheet' : this.data.isEmailLoginFlow ? '#email-login' : '#login-two-step';
      const sheet = this.selectComponent?.(sheetId);
      if (sheet && typeof sheet.goBack === 'function' && sheet.goBack()) return;
    }
    wx.navigateBack();
  },
});
