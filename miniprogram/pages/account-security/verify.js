function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const users = require('../../services/user');
const { openLoginPage } = require('../../utils/login-gate');

const operations = {
  login: { title: '登录两步验证', description: '获取并填写发送至绑定邮箱的验证码。', action: '完成登录', flows: [['login', '邮箱验证码']] },
  emailLogin: { title: '邮箱登录', description: '获取并填写发送至绑定邮箱的验证码。', action: '完成登录', flows: [['login', '邮箱验证码']] },
  bind: { title: '绑定 QQ 邮箱', description: '绑定后可使用邮箱保护账号。', action: '绑定邮箱', email: 'QQ 邮箱', flows: [['bind', '邮箱验证码']] },
  unbind: { title: '解绑 QQ 邮箱', description: '解绑后会同时关闭登录两步验证。', action: '确认解绑', flows: [['unbind', '原邮箱验证码']] },
  enable: { title: '开启登录两步验证', description: '重新登录时需要完成微信及邮箱验证。', action: '确认开启', flows: [['enable', '邮箱验证码']] },
  disable: { title: '关闭登录两步验证', description: '关闭后，解绑等敏感操作仍需验证邮箱。', action: '确认关闭', flows: [['disable', '邮箱验证码']] },
  recovery: { title: '恢复账号邮箱', description: '先验证可访问的新邮箱，再提交人工审核。提交后可联系微信小程序客服，提供申请编号并核验账号归属。', action: '提交恢复申请',
    email: '可访问的新 QQ 邮箱', flows: [['recovery', '新邮箱验证码']] },
};
const statuses = { pending: '等待人工审核', approved: '审核通过', rejected: '审核未通过', expired: '申请已过期' };

Page({
  data: { form: null, context: {}, flows: [], email: '', maskedEmail: '', error: '', busy: false, recovery: null,
    recoveryLabel: '', loading: true, needsLogin: false, isLoginFlow: false, isEmailLoginFlow: false, isRecoveryFlow: false },
  onLoad(options = {}) {
    const mode = options.mode;
    if (!Object.prototype.hasOwnProperty.call(operations, mode)) return this.setData({ loading: false, error: '安全操作无效' });
    this._mode = mode;
    this._challenge = ['login', 'emailLogin', 'recovery'].includes(mode) ? users.getLoginChallenge() : null;
    this._hadChallenge = Boolean(this._challenge);
    this._version = users.getSessionVersion();
    const form = operations[mode];
    const context = this._challenge ? { loginTicket: this._challenge.token } : {};
    const readyNow = ((mode === 'login' || mode === 'emailLogin') && Boolean(this._challenge)) ||
      (mode === 'recovery' && Boolean(this._challenge || users.getCachedUser()));
    this.setData({
      form,
      context,
      isLoginFlow: mode === 'login',
      isEmailLoginFlow: mode === 'emailLogin',
      isRecoveryFlow: mode === 'recovery',
      flows: form.flows.map(([purpose, label]) => ({ purpose, label })),
      maskedEmail: this._challenge?.maskedEmail || users.getCachedAccountSecurity()?.maskedEmail || '',
      ...(readyNow ? { loading: false } : {}),
    });
  },
  async onShow() {
    this._visible = true;
    if (!this._mode) return;
    const request = this._read = {};
    try {
      if (!this._challenge) await users.restore({ force: false });
      if (!this._visible || this._read !== request) return;
      if (!this._challenge && (this._mode === 'login' || this._mode === 'emailLogin' || !users.getCachedUser())) {
        this.setData({ loading: false, needsLogin: true, error: '请先通过微信登录' });
        return;
      }
      const valid = () => this._visible && this._read === request && users.getSessionVersion() === this._version;
      if (this._mode === 'recovery') {
        if (!this._challenge && !this.data.maskedEmail) {
          users.getAccountSecurity().then(settings => {
            if (valid() && settings?.maskedEmail) this.setData({ maskedEmail: settings.maskedEmail });
          }).catch(() => {});
        }
      } else if (!this._challenge) {
        const settings = await users.getAccountSecurity();
        if (valid()) this.setData({ maskedEmail: settings.maskedEmail });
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
  editEmail(event) { if (!this.data.busy) this.setData({ email: event.detail.value, error: '' }); },
  showRecovery(recovery) {
    this.setData({ recovery, recoveryLabel: recovery ? statuses[recovery.status] : '', email: '' });
  },
  async verify(event) {
    if (this.data.busy || !this._visible || this._version !== users.getSessionVersion()) return;
    const input = { ...this.data.context, email: this.data.email, verification: event.detail.verification };
    this.setData({ busy: true, error: '' });
    const current = () => this._visible && this._version === users.getSessionVersion();
    try {
      if (this._mode === 'login') {
        const user = await users.completeSecurityLogin(this._challenge, input.verification, current);
        if (!current()) return;
        this.getOpenerEventChannel().emit('securityLoginSuccess', user);
      } else if (this._mode === 'recovery') {
        const result = await users.securityRequest('submitSecurityRecovery', input);
        if (current()) this.showRecovery(result);
        return;
      } else {
        await users.securityRequest('updateAccountSecurity', { ...input, operation: this._mode });
        if (!current()) return;
        showAppToast({ title: '安全设置已更新' });
      }
      if (current()) this.back();
    } catch (error) {
      if (this._visible) this.setData({ error: error.message, needsLogin: error.code === 'SECURITY_REAUTH_REQUIRED' });
    } finally {
      if (this._visible) this.setData({ busy: false });
    }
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
  openRecovery() { if (!this.data.busy) wx.navigateTo({ url: '/pages/account-security/verify?mode=recovery' }); },
  openNewRecovery() { this.showRecovery(null); },
  copyCase() { if (this.data.recovery?.caseId) wx.setClipboardData({ data: this.data.recovery.caseId }); },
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
