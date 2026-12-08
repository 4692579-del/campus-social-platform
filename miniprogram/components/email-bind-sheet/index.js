const users = require('../../services/user');
const { DEFAULT_LAYOUT, readTabLayout } = require('../../utils/tab-page-layout');

const CLOSE_MS = 240;
const QQ_NUMBER_PATTERN = /^[0-9]{5,15}$/;

function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

function sanitizeQqDigits(value) {
  return String(value || '').replace(/[^0-9]/g, '').slice(0, 15);
}

function maskQqEmail(qqNumber) {
  if (!qqNumber) return '';
  return qqNumber.length <= 2 ? `${qqNumber[0]}••••@qq.com` : `${qqNumber[0]}••••${qqNumber.slice(-1)}@qq.com`;
}

function formatBeijingDateTime(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp + 8 * 3600000);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function buildCodeSlots(code, focused) {
  const digits = String(code || '').slice(0, 6);
  const activeIndex = focused ? Math.min(digits.length, 5) : -1;
  return Array.from({ length: 6 }, (_, index) => {
    const value = digits[index] || '';
    return { index, value, filled: value !== '', active: index === activeIndex };
  });
}

Component({
  properties: {
    mode: { type: String, value: 'bind' },
    currentMaskedEmail: {
      type: String,
      value: '',
      observer(value) {
        if (this.properties.mode === 'recovery' && value && !this.data.originalMaskedEmail) {
          this.setData({ originalMaskedEmail: value });
        }
      },
    },
    fullScreen: { type: Boolean, value: false },
  },
  data: {
    sheetTop: DEFAULT_LAYOUT.navHeight,
    closing: false,
    step: 0,
    doneStep: 2,
    suppressSlide: false,
    qqNumber: '',
    emailFocus: false,
    emailFocused: false,
    emailError: '',
    checkingCurrentEmail: false,
    originalMaskedEmail: '',
    maskedEmail: '',
    code: '',
    codeFocus: false,
    codeFocused: false,
    codeSlots: buildCodeSlots('', false),
    codeError: '',
    resending: false,
    resendSeconds: 0,
    verifying: false,
    keyboardHeight: 0,
    recovery: null,
    recoveryExpiresText: '',
    recoveryJustSubmitted: false,
    isRecoveryLogin: false,
  },
  lifetimes: {
    attached() {
      this._sessionVersion = users.getSessionVersion();
      this._ownerId = users.getCachedUser()?._id || '';
      this._otp = null;
      this._matchedCurrentEmail = '';
      this._requestId = 0;
      const mode = this.properties.mode;
      const isLoginChallengeMode = mode === 'loginTwoStep' || mode === 'emailLogin';
      const activeChallenge = users.getLoginChallenge?.() || null;
      this._challenge = (isLoginChallengeMode || (mode === 'recovery' && activeChallenge)) ? activeChallenge : null;
      const patch = {
        doneStep: mode === 'enableTwoStep' ? 1 : 2,
        isRecoveryLogin: mode === 'recovery' && Boolean(this._challenge),
      };
      if (isLoginChallengeMode) {
        patch.maskedEmail = this._challenge?.maskedEmail || this.properties.currentMaskedEmail || '';
      } else if (mode === 'recovery') {
        patch.originalMaskedEmail = this._challenge?.maskedEmail || this.properties.currentMaskedEmail || '';
      } else if ((mode === 'unbind' || mode === 'disableTwoStep') && this.properties.currentMaskedEmail) {
        patch.maskedEmail = this.properties.currentMaskedEmail;
      }
      this.setData(patch);
      this.updateLayout();
      this._timer = setInterval(() => this.updateCountdown(), 1000);
      if (mode === 'recovery') this.loadRecoveryStatus({ silent: true });
    },
    detached() {
      this._detached = true;
      this._requestId++;
      clearInterval(this._timer);
      clearTimeout(this._closeTimer);
    },
  },
  pageLifetimes: {
    resize() {
      this.updateLayout();
    },
    show() {
      if (
        this.properties.mode === 'recovery' &&
        !this.data.closing &&
        !this.data.verifying &&
        this.data.step === this.data.doneStep &&
        this.data.recovery?.status === 'pending'
      ) {
        this.loadRecoveryStatus({ silent: true, forceStatus: true });
      }
    },
  },
  methods: {
    updateLayout() {
      const { navHeight } = readTabLayout(wx);
      if (navHeight && navHeight !== this.data.sheetTop) {
        this.setData({ sheetTop: navHeight });
      }
    },
    recoveryContext() {
      return this._challenge ? { loginTicket: this._challenge.token } : {};
    },
    isCurrentSession(requestId) {
      if (this._detached || this.data.closing) return false;
      if (requestId !== undefined && requestId !== this._requestId) return false;
      if (this.properties.mode === 'loginTwoStep' || this.properties.mode === 'emailLogin') {
        return Boolean(this._challenge) && users.getLoginChallenge?.() === this._challenge;
      }
      if (this.properties.mode === 'recovery' && this._challenge) {
        return users.getLoginChallenge?.() === this._challenge;
      }
      return Boolean(this._ownerId) &&
        this._sessionVersion === users.getSessionVersion() &&
        this._ownerId === (users.getCachedUser()?._id || '');
    },
    updateCountdown() {
      const retryAt = this._otp?.retryAt || 0;
      const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      if (seconds !== this.data.resendSeconds) {
        this.setData({ resendSeconds: seconds });
      }
    },
    handleSecurityErrorSideEffects(error) {
      if (error.code === 'SECURITY_STATE_CHANGED') this.triggerEvent('statechange');
      if (error.code === 'SECURITY_REAUTH_REQUIRED') this.triggerEvent('reauth');
    },
    async loadRecoveryStatus({ silent = false, forceStatus = false } = {}) {
      if (this.properties.mode !== 'recovery' || this._detached || this.data.closing) return;
      if (!this.isCurrentSession()) {
        this.triggerEvent('reauth');
        return;
      }
      const requestId = silent ? this._requestId : ++this._requestId;
      try {
        const recovery = await users.securityRequest('getSecurityRecovery', this.recoveryContext());
        if (!this.isCurrentSession(requestId)) return;
        const expiresText = recovery?.expiresAt ? formatBeijingDateTime(recovery.expiresAt) : '';
        if (recovery) {
          const idleAtStart = this.data.step === 0 && !this.data.qqNumber && !this.data.emailFocused;
          const alreadyViewingStatus = this.data.step === this.data.doneStep;
          if (forceStatus || alreadyViewingStatus || idleAtStart) {
            this.setData({
              recovery,
              recoveryExpiresText: expiresText,
              recoveryJustSubmitted: alreadyViewingStatus && this.data.recoveryJustSubmitted && recovery.status === 'pending',
              step: this.data.doneStep,
              suppressSlide: !forceStatus && !alreadyViewingStatus,
            });
          } else {
            this.setData({ recovery, recoveryExpiresText: expiresText });
          }
        }
      } catch (error) {
        if (!this.isCurrentSession(requestId)) return;
        this.handleSecurityErrorSideEffects(error);
      }
    },
    startNewRecovery() {
      if (this.properties.mode !== 'recovery' || this.data.closing || this.data.verifying) return;
      if (this.data.recovery?.status === 'pending') return;
      this._otp = null;
      this.setData({
        suppressSlide: false,
        step: 0,
        qqNumber: '',
        emailError: '',
        code: '',
        codeError: '',
        codeSlots: buildCodeSlots('', false),
        resending: false,
        resendSeconds: 0,
        recoveryJustSubmitted: false,
      });
    },
    copyCase() {
      const caseId = this.data.recovery?.caseId;
      if (!caseId || this.data.closing) return;
      wx.setClipboardData({
        data: caseId,
        success: () => {
          if (this.isCurrentSession()) showAppToast({ title: '已复制申请编号', icon: 'none' });
        },
        fail: () => {
          if (this.isCurrentSession()) showAppToast({ title: '复制失败，请重试', icon: 'none' });
        },
      });
    },
    completeApprovedRecovery() {
      if (this.data.closing) return;
      if (this.data.isRecoveryLogin) {
        this.triggerEvent('reauth');
        return;
      }
      this.triggerEvent('statechange');
      this.close();
    },
    onEmailInput(event) {
      if (this.data.step !== 0 || this.data.checkingCurrentEmail) return;
      const qqNumber = sanitizeQqDigits(event.detail.value);
      this.setData({ qqNumber, emailError: '' });
      return qqNumber;
    },
    onEmailFocus() {
      this.setData({ emailFocused: true });
    },
    onEmailBlur() {
      this.setData({ emailFocused: false, emailFocus: false, keyboardHeight: 0 });
    },
    clearEmail() {
      if (this.data.step !== 0 || this.data.checkingCurrentEmail) return;
      this.setData({ qqNumber: '', emailError: '', emailFocus: true });
    },
    focusCodeInput() {
      if (this.data.verifying || this.data.step !== 1 || this.properties.mode === 'enableTwoStep') return;
      if (!this.data.codeFocus) this.setData({ codeFocus: true });
    },
    onCodeInput(event) {
      if (this.data.verifying || this.data.step !== 1 || this.properties.mode === 'enableTwoStep') return;
      const code = String(event.detail.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      this.setData({
        code,
        codeSlots: buildCodeSlots(code, this.data.codeFocused),
        codeError: '',
      });
      return code;
    },
    onCodeFocus() {
      this.setData({
        codeFocused: true,
        codeSlots: buildCodeSlots(this.data.code, true),
      });
    },
    onCodeBlur() {
      this.setData({
        codeFocused: false,
        codeFocus: false,
        codeSlots: buildCodeSlots(this.data.code, false),
        keyboardHeight: 0,
      });
    },
    onKeyboardHeightChange(event) {
      const height = Math.max(0, Number(event?.detail?.height) || 0);
      if (height !== this.data.keyboardHeight) {
        this.setData({ keyboardHeight: height });
      }
    },
    async sendCodeForEmail(email, requestId) {
      const mode = this.properties.mode;
      const payload = (mode === 'loginTwoStep' || mode === 'emailLogin')
        ? { purpose: 'login', loginTicket: this._challenge?.token }
        : mode === 'disableTwoStep'
          ? { purpose: 'disable' }
          : mode === 'unbind'
            ? { purpose: 'unbind', currentEmail: email }
            : mode === 'recovery'
              ? { purpose: 'recovery', email, ...this.recoveryContext() }
              : { purpose: 'bind', email };
      try {
        const result = await users.securityRequest('sendSecurityCode', payload);
        if (!this.isCurrentSession(requestId)) return;
        this._otp = { ...result, email: email || '' };
        const seconds = Math.max(0, Math.ceil((result.retryAt - Date.now()) / 1000));
        this.setData({
          resending: false,
          maskedEmail: result.maskedEmail || this.data.maskedEmail,
          codeError: '',
          resendSeconds: seconds,
        });
      } catch (error) {
        if (!this.isCurrentSession(requestId)) return;
        if (mode === 'recovery' && error.code === 'SECURITY_RECOVERY_PENDING') {
          this._otp = null;
          this.setData({ resending: false, codeError: '' });
          await this.loadRecoveryStatus({ forceStatus: true });
          return;
        }
        const retryAt = error.detail?.retryAt || 0;
        if (retryAt) {
          this._otp = { ...(this._otp || { email: email || '' }), retryAt };
        }
        const seconds = Math.max(0, Math.ceil(((this._otp?.retryAt || 0) - Date.now()) / 1000));
        this.setData({
          resending: false,
          resendSeconds: seconds,
          codeError: error.message || '验证码发送失败，请稍后重试',
        });
        this.handleSecurityErrorSideEffects(error);
      }
    },
    async continueTwoStep() {
      const mode = this.properties.mode;
      if (this.data.closing || this.data.step !== 0 || this.data.verifying) return;
      if (mode === 'enableTwoStep') {
        const requestId = ++this._requestId;
        this.setData({ verifying: true, emailError: '' });
        try {
          const result = await users.securityRequest('updateAccountSecurity', { operation: 'enable' });
          if (!this.isCurrentSession(requestId)) return;
          this.setData({ verifying: false, step: 1, emailError: '' });
          this.triggerEvent('bound', { settings: result.settings });
        } catch (error) {
          if (!this.isCurrentSession(requestId)) return;
          this.setData({
            verifying: false,
            emailError: error.message || '开启两步验证失败，请稍后重试',
          });
          this.handleSecurityErrorSideEffects(error);
        }
        return;
      }
      if (mode !== 'disableTwoStep' && mode !== 'loginTwoStep' && mode !== 'emailLogin') return;
      if ((mode === 'loginTwoStep' || mode === 'emailLogin') && (!this._challenge || users.getLoginChallenge?.() !== this._challenge)) {
        this.triggerEvent('reauth');
        return;
      }
      if (this._otp && this._otp.id && this._otp.expiresAt > Date.now()) {
        this.setData({
          step: 1,
          codeError: '',
          codeSlots: buildCodeSlots(this.data.code, false),
        });
        this.updateCountdown();
        return;
      }
      const requestId = ++this._requestId;
      this._otp = { email: '', id: '', retryAt: 0, expiresAt: 0 };
      this.setData({
        step: 1,
        code: '',
        codeFocus: false,
        codeFocused: false,
        codeSlots: buildCodeSlots('', false),
        codeError: '',
        resending: true,
        resendSeconds: 0,
        keyboardHeight: 0,
      });
      return this.sendCodeForEmail('', requestId);
    },
    async continueToVerify() {
      if (this.data.closing || this.data.step !== 0 || this.data.checkingCurrentEmail) return;
      const mode = this.properties.mode;
      const isUnbind = mode === 'unbind';
      const isRecovery = mode === 'recovery';
      const qqNumber = sanitizeQqDigits(this.data.qqNumber);
      if (!QQ_NUMBER_PATTERN.test(qqNumber)) {
        this.setData({
          qqNumber,
          emailError: isUnbind ? '请输入有效的当前 QQ 号' : isRecovery ? '请输入有效的新 QQ 号' : '请输入有效的 QQ 号',
        });
        return;
      }
      const email = `${qqNumber}@qq.com`;
      const maskedEmail = isUnbind ? (this.data.maskedEmail || maskQqEmail(qqNumber)) : maskQqEmail(qqNumber);

      // 解绑模式先在云端核对输入是否与当前绑定邮箱一致，不匹配则停留在第 0 步不发码。
      if (isUnbind && this._matchedCurrentEmail !== email) {
        const checkId = ++this._requestId;
        this.setData({
          qqNumber,
          emailFocus: false,
          emailFocused: false,
          emailError: '',
          keyboardHeight: 0,
          checkingCurrentEmail: true,
        });
        try {
          const matched = await users.securityRequest('verifyCurrentEmail', { email });
          if (!this.isCurrentSession(checkId)) return;
          this._matchedCurrentEmail = email;
          this.setData({
            checkingCurrentEmail: false,
            maskedEmail: matched?.maskedEmail || maskedEmail,
          });
        } catch (error) {
          if (!this.isCurrentSession(checkId)) return;
          this.setData({
            checkingCurrentEmail: false,
            emailError: error.message || '输入的邮箱与当前绑定邮箱不一致',
          });
          this.handleSecurityErrorSideEffects(error);
          return;
        }
      }

      // 同一邮箱已有未过期验证码时直接滑入第二步，不重复触发冷却。
      if (this._otp && this._otp.email === email && this._otp.id && this._otp.expiresAt > Date.now()) {
        this.setData({
          qqNumber,
          emailFocus: false,
          emailFocused: false,
          emailError: '',
          keyboardHeight: 0,
          suppressSlide: false,
          step: 1,
          maskedEmail: this._otp.maskedEmail || maskedEmail,
          codeError: '',
          codeSlots: buildCodeSlots(this.data.code, false),
        });
        this.updateCountdown();
        return;
      }

      // 立即滑入验证码页，后台发起真实发送请求。
      const requestId = ++this._requestId;
      this._otp = { email, id: '', retryAt: 0, expiresAt: 0 };
      this.setData({
        qqNumber,
        emailFocus: false,
        emailFocused: false,
        emailError: '',
        keyboardHeight: 0,
        suppressSlide: false,
        step: 1,
        maskedEmail,
        code: '',
        codeFocus: false,
        codeFocused: false,
        codeSlots: buildCodeSlots('', false),
        codeError: '',
        resending: true,
        resendSeconds: 0,
      });
      return this.sendCodeForEmail(email, requestId);
    },
    canGoBack() {
      return !this.data.closing && !this.data.verifying &&
        this.data.step > 0 && this.data.step < this.data.doneStep;
    },
    goBack() {
      if (!this.canGoBack()) return false;
      if (this.data.resending) this._requestId++;
      this.setData({
        suppressSlide: false,
        step: 0,
        resending: false,
        codeFocus: false,
        codeFocused: false,
        codeSlots: buildCodeSlots(this.data.code, false),
        codeError: '',
        keyboardHeight: 0,
      });
      return true;
    },
    async resendCode() {
      const mode = this.properties.mode;
      if (this.data.closing || mode === 'enableTwoStep' || this.data.step !== 1 || this.data.verifying || this.data.resending) return;
      if (this._otp?.retryAt > Date.now()) return;
      let email = '';
      if (mode !== 'disableTwoStep' && mode !== 'loginTwoStep' && mode !== 'emailLogin') {
        const qqNumber = sanitizeQqDigits(this.data.qqNumber);
        email = this._otp?.email || this._matchedCurrentEmail || (QQ_NUMBER_PATTERN.test(qqNumber) ? `${qqNumber}@qq.com` : '');
        if (!email) {
          this.goBack();
          return;
        }
      }
      const requestId = ++this._requestId;
      this.setData({
        resending: true,
        code: '',
        codeSlots: buildCodeSlots('', this.data.codeFocused),
        codeError: '',
      });
      await this.sendCodeForEmail(email, requestId);
    },
    async verifyAndSubmit() {
      const mode = this.properties.mode;
      if (this.data.closing || mode === 'enableTwoStep' || this.data.step !== 1 || this.data.verifying) return;
      const otp = this._otp;
      if (this.data.resending && !otp?.id) {
        this.setData({ codeError: '验证码正在发送，请稍候' });
        return;
      }
      const code = this.data.code;
      if (!otp?.id || !/^[0-9]{6}$/.test(code)) {
        this.setData({ codeError: '请输入六位邮箱验证码' });
        return;
      }
      if (otp.expiresAt <= Date.now()) {
        this.setData({ codeError: '验证码已失效，请重新发送' });
        return;
      }
      const requestId = ++this._requestId;
      this.setData({
        verifying: true,
        codeError: '',
        codeFocus: false,
        codeFocused: false,
        codeSlots: buildCodeSlots(code, false),
        keyboardHeight: 0,
      });
      try {
        if (mode === 'loginTwoStep' || mode === 'emailLogin') {
          const user = await users.completeSecurityLogin(
            this._challenge,
            { login: { id: otp.id, code } },
            () => this.isCurrentSession(requestId),
          );
          if (this._detached || this.data.closing || requestId !== this._requestId) return;
          this._otp = null;
          this._challenge = null;
          this.setData({ verifying: false, codeError: '', resendSeconds: 0 });
          this.triggerEvent('loginsuccess', { user });
          return;
        }
        if (mode === 'recovery') {
          const recovery = await users.securityRequest('submitSecurityRecovery', {
            ...this.recoveryContext(),
            email: otp.email,
            verification: { recovery: { id: otp.id, code } },
          });
          if (!this.isCurrentSession(requestId)) return;
          this._otp = null;
          this.setData({
            verifying: false,
            suppressSlide: false,
            step: this.data.doneStep,
            codeError: '',
            resendSeconds: 0,
            recovery,
            recoveryExpiresText: recovery?.expiresAt ? formatBeijingDateTime(recovery.expiresAt) : '',
            recoveryJustSubmitted: true,
          });
          this.triggerEvent('submitted', { recovery });
          return;
        }
        const input = mode === 'disableTwoStep'
          ? { operation: 'disable', verification: { disable: { id: otp.id, code } } }
          : mode === 'unbind'
            ? { operation: 'unbind', verification: { unbind: { id: otp.id, code } } }
            : { operation: 'bind', email: otp.email, verification: { bind: { id: otp.id, code } } };
        const result = await users.securityRequest('updateAccountSecurity', input);
        if (!this.isCurrentSession(requestId)) return;
        this._otp = null;
        this.setData({
          verifying: false,
          step: this.data.doneStep,
          codeError: '',
          resendSeconds: 0,
        });
        this.triggerEvent('bound', { settings: result.settings });
      } catch (error) {
        if (!this.isCurrentSession(requestId)) return;
        if (mode === 'recovery' && error.code === 'SECURITY_RECOVERY_PENDING') {
          this._otp = null;
          this.setData({ verifying: false, codeError: '' });
          await this.loadRecoveryStatus({ forceStatus: true });
          return;
        }
        this.setData({
          verifying: false,
          codeError: error.message || '验证失败，请核对后重试',
        });
        this.handleSecurityErrorSideEffects(error);
      }
    },
    openRecovery() {
      if (this.data.closing || this.data.verifying || (this.properties.mode !== 'loginTwoStep' && this.properties.mode !== 'emailLogin')) return;
      this.setData({ codeFocus: false, codeFocused: false, keyboardHeight: 0 });
      this.triggerEvent('recovery');
    },
    onBackdropTap() {
      if (this.data.verifying || this.data.checkingCurrentEmail) return;
      this.close();
    },
    finish() {
      this.close();
    },
    close() {
      if (this.data.closing || this.data.verifying || this.data.checkingCurrentEmail) return;
      this._requestId++;
      this.setData({
        closing: true,
        emailFocus: false,
        codeFocus: false,
        keyboardHeight: 0,
      });
      this._closeTimer = setTimeout(() => {
        if (!this._detached) this.triggerEvent('close');
      }, CLOSE_MS);
    },
    stopMove() {},
  },
});
