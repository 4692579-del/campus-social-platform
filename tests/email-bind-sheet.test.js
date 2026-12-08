const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sections } = require('../miniprogram/pages/settings/content');
const dockMaterial = require('../miniprogram/utils/dock-transparency');
const tabPageLayout = require('../miniprogram/utils/tab-page-layout');

function sheetFixture({ securityRequest, completeSecurityLogin, loginChallenge = null, loggedIn = true, now = () => Date.now(), mode = 'bind', currentMaskedEmail = '' } = {}) {
  let user = loggedIn ? { _id: 'alice' } : null;
  let sessionVersion = 1;
  let challenge = loginChallenge;
  let definition;
  const events = [];
  const timeouts = [];
  const clipboard = [];
  const toasts = [];
  let intervalCallback = null;
  const users = {
    getCachedUser: () => user,
    getSessionVersion: () => sessionVersion,
    getLoginChallenge: () => challenge,
    completeSecurityLogin: async (ch, verification, isCurrent) => {
      const result = await completeSecurityLogin(ch, verification, isCurrent);
      challenge = null;
      return result;
    },
    securityRequest: (action, input) => securityRequest(action, input),
  };
  const RealDate = Date;
  class FakeDate extends RealDate {
    static now() { return now(); }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/components/email-bind-sheet/index.js'), 'utf8'), {
    Component: value => { definition = value; },
    Date: FakeDate,
    setTimeout(callback, delay) { const entry = { callback, delay, cleared: false }; timeouts.push(entry); return entry; },
    clearTimeout(entry) { if (entry) entry.cleared = true; },
    setInterval(callback) { intervalCallback = callback; return {}; },
    clearInterval() { intervalCallback = null; },
    wx: {
      getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: 375 }),
      getMenuButtonBoundingClientRect: () => ({ top: 48, height: 32 }),
      setClipboardData({ data, success }) { clipboard.push(data); if (success) success(); },
      showToast: options => toasts.push(options.title),
    },
    require(name) {
      if (name === '../../services/user') return users;
      if (name === '../../utils/tab-page-layout') return tabPageLayout;
      throw new Error(`unexpected require: ${name}`);
    },
  });
  const instance = {
    ...definition.methods,
    properties: { mode, currentMaskedEmail },
    data: structuredClone(definition.data),
    setData(values) { Object.assign(this.data, values); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
  };
  definition.lifetimes.attached.call(instance);
  return {
    instance, events, clipboard, toasts,
    show() { definition.pageLifetimes?.show?.call(instance); },
    tick() { if (intervalCallback) intervalCallback(); },
    flushTimeouts() { for (const t of timeouts.splice(0)) if (!t.cleared) t.callback(); },
    detach() { definition.lifetimes.detached.call(instance); },
    switchAccount() { user = { _id: 'bob' }; sessionVersion++; },
  };
}

function sectionFixture({ security, loggedIn = true, show = true } = {}) {
  let user = loggedIn ? { _id: 'alice' } : null;
  let sessionVersion = 1;
  let definition;
  const navigated = [];
  const toasts = [];
  let loginOpened = false;
  const users = {
    getCachedUser: () => user,
    getSessionVersion: () => sessionVersion,
    searchSessionKey: () => `${user?._id}:${sessionVersion}`,
    getCachedAccountSecurity: () => security,
    getAccountSecurity: () => Promise.resolve(security),
    restore: () => Promise.resolve(user),
    securityRequest: () => Promise.resolve({ settings: security }),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/settings/section.js'), 'utf8'), {
    Page: value => { definition = value; },
    setTimeout, clearTimeout,
    wx: {
      navigateTo: options => navigated.push(options.url),
      showToast: value => toasts.push(value.title),
      navigateBack: () => {},
    },
    require(name) {
      if (name === './content') return { sections };
      if (name === '../../services/user') return users;
      if (name === '../../utils/dock-transparency') return dockMaterial;
      if (name === '../../utils/login-gate') return { openLoginPage: () => { loginOpened = true; } };
      return { showGlassModal: () => Promise.resolve({ confirm: false }), findDialog: () => null };
    },
  });
  const page = { ...definition, data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } };
  page.onLoad({ id: 'account' });
  if (show) page.onShow();
  return {
    page, navigated, toasts,
    loginOpened: () => loginOpened,
    switchAccount(nextSecurity) { user = { _id: 'bob' }; sessionVersion++; security = nextSecurity; },
  };
}

test('初次绑定：纯数字 QQ 号输入，点击继续立即滑入验证码页并后台发送，验证成功后滑入完成页', async () => {
  let time = 1_700_000_000_000;
  const calls = [];
  let resolveFirstSend;
  const f = sheetFixture({
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'sendSecurityCode' && calls.length === 1) {
        return new Promise(resolve => { resolveFirstSend = resolve; });
      }
      if (action === 'sendSecurityCode') {
        return Promise.resolve({
          id: `otp_${calls.length}`,
          maskedEmail: '1••••9@qq.com',
          retryAt: time + 60_000,
          expiresAt: time + 300_000,
        });
      }
      if (action === 'updateAccountSecurity') {
        return Promise.resolve({
          settings: { maskedEmail: '1••••9@qq.com', twoStep: false, loginNotices: false, mailReady: true },
        });
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  assert.equal(f.instance.data.sheetTop, 88);
  assert.equal(f.instance.data.step, 0);

  assert.equal(f.instance.onEmailInput({ detail: { value: '12a3' } }), '123');
  await f.instance.continueToVerify();
  assert.equal(calls.length, 0);
  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.emailError, '请输入有效的 QQ 号');

  assert.equal(f.instance.onEmailInput({ detail: { value: '12345abc6789@qq.com' } }), '123456789');
  const sendPromise = f.instance.continueToVerify();

  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.maskedEmail, '1••••9@qq.com');
  assert.equal(f.instance.data.resending, true);
  assert.deepEqual(calls[0], { action: 'sendSecurityCode', input: { email: '123456789@qq.com', purpose: 'bind' } });

  await f.instance.verifyAndSubmit();
  assert.equal(calls.length, 1);
  assert.equal(f.instance.data.codeError, '验证码正在发送，请稍候');

  resolveFirstSend({
    id: 'otp_1',
    maskedEmail: '1••••9@qq.com',
    retryAt: time + 60_000,
    expiresAt: time + 300_000,
  });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);
  assert.equal(f.instance.data.resendSeconds, 60);

  f.instance.goBack();
  assert.equal(f.instance.data.step, 0);
  await f.instance.continueToVerify();
  assert.equal(calls.length, 1);
  assert.equal(f.instance.data.step, 1);

  await f.instance.resendCode();
  assert.equal(calls.length, 1);
  time += 60_000;
  f.tick();
  assert.equal(f.instance.data.resendSeconds, 0);
  await f.instance.resendCode();
  assert.equal(calls.length, 2);

  f.instance.onCodeInput({ detail: { value: '654321' } });
  assert.deepEqual(Array.from(f.instance.data.codeSlots, s => s.value), ['6', '5', '4', '3', '2', '1']);
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[2], {
    action: 'updateAccountSecurity',
    input: {
      email: '123456789@qq.com',
      operation: 'bind',
      verification: { bind: { id: 'otp_2', code: '654321' } },
    },
  });
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.events[0].name, 'bound');
  f.instance.finish();
  f.flushTimeouts();
  assert.equal(f.events[1].name, 'close');
  f.detach();
});

test('解绑流程：先输入并核对当前已绑定邮箱，错误时拦截不发码，正确后立即滑入验证页并完成解绑', async () => {
  let time = 1_700_000_000_000;
  const calls = [];
  let resolveSend;
  const f = sheetFixture({
    mode: 'unbind',
    currentMaskedEmail: '1••••6@qq.com',
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'verifyCurrentEmail') {
        if (input.email !== '123456@qq.com') {
          return Promise.reject(Object.assign(new Error('输入的邮箱与当前绑定邮箱不一致'), { code: 'SECURITY_EMAIL_MISMATCH' }));
        }
        return Promise.resolve({ matched: true, maskedEmail: '1••••6@qq.com' });
      }
      if (action === 'sendSecurityCode') return new Promise(resolve => { resolveSend = resolve; });
      if (action === 'updateAccountSecurity') {
        return Promise.resolve({ settings: { maskedEmail: '', twoStep: false, loginNotices: false, mailReady: true } });
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.maskedEmail, '1••••6@qq.com');

  assert.equal(f.instance.onEmailInput({ detail: { value: '12a3' } }), '123');
  await f.instance.continueToVerify();
  assert.equal(calls.length, 0);
  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.emailError, '请输入有效的当前 QQ 号');

  assert.equal(f.instance.onEmailInput({ detail: { value: '199996' } }), '199996');
  await f.instance.continueToVerify();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { action: 'verifyCurrentEmail', input: { email: '199996@qq.com' } });
  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.emailError, '输入的邮箱与当前绑定邮箱不一致');

  assert.equal(f.instance.onEmailInput({ detail: { value: '123456' } }), '123456');
  const sendPromise = f.instance.continueToVerify();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.resending, true);
  assert.deepEqual(calls[1], { action: 'verifyCurrentEmail', input: { email: '123456@qq.com' } });
  assert.deepEqual(calls[2], { action: 'sendSecurityCode', input: { purpose: 'unbind', currentEmail: '123456@qq.com' } });

  resolveSend({ id: 'unbind_otp', maskedEmail: '1••••6@qq.com', retryAt: time + 60_000, expiresAt: time + 300_000 });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);
  assert.equal(f.instance.data.resendSeconds, 60);

  f.instance.onCodeInput({ detail: { value: '112233' } });
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[3], {
    action: 'updateAccountSecurity',
    input: { operation: 'unbind', verification: { unbind: { id: 'unbind_otp', code: '112233' } } },
  });
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.events[0].name, 'bound');
  assert.equal(f.events[0].detail.settings.maskedEmail, '');
  f.detach();
});

test('后台发送失败在验证码页清晰展示错误，切账号或返回后迟到响应不污染状态', async () => {
  let rejectSend;
  const f = sheetFixture({
    securityRequest: () => new Promise((_, reject) => { rejectSend = reject; }),
  });
  f.instance.onEmailInput({ detail: { value: '987654321' } });
  const pending = f.instance.continueToVerify();
  assert.equal(f.instance.data.step, 1);
  rejectSend(Object.assign(new Error('该邮箱无法绑定，请使用其他 QQ 邮箱'), { code: 'SECURITY_EMAIL_UNAVAILABLE' }));
  await pending;
  assert.equal(f.instance.data.resending, false);
  assert.equal(f.instance.data.codeError, '该邮箱无法绑定，请使用其他 QQ 邮箱');

  let resolveLate;
  const f2 = sheetFixture({
    securityRequest: () => new Promise(resolve => { resolveLate = resolve; }),
  });
  f2.instance.onEmailInput({ detail: { value: '123456' } });
  const late = f2.instance.continueToVerify();
  f2.instance.goBack();
  assert.equal(f2.instance.data.step, 0);
  f2.switchAccount();
  resolveLate({ id: 'otp_late', maskedEmail: '1••••6@qq.com', retryAt: Date.now() + 60_000, expiresAt: Date.now() + 300_000 });
  await late;
  assert.equal(f2.instance.data.step, 0);
  assert.equal(f2.instance.data.resendSeconds, 0);
  assert.equal(f2.events.length, 0);
  f.detach();
  f2.detach();
});

test('开启两步验证：绑定邮箱后无需验证码，点击开启直接提交并滑入完成页', async () => {
  const calls = [];
  const f = sheetFixture({
    mode: 'enableTwoStep',
    currentMaskedEmail: '1••••6@qq.com',
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      return Promise.resolve({
        settings: { maskedEmail: '1••••6@qq.com', twoStep: true, loginNotices: false, mailReady: true },
      });
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.doneStep, 1);

  await f.instance.continueTwoStep();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { action: 'updateAccountSecurity', input: { operation: 'enable' } });
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.events[0].name, 'bound');
  assert.equal(f.events[0].detail.settings.twoStep, true);
  f.detach();
});

test('关闭两步验证：点击关闭立即滑入邮箱验证页并后台发码，核验通过后滑入已关闭页', async () => {
  let time = 1_700_000_000_000;
  const calls = [];
  let resolveSend;
  const f = sheetFixture({
    mode: 'disableTwoStep',
    currentMaskedEmail: '1••••6@qq.com',
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'sendSecurityCode') return new Promise(resolve => { resolveSend = resolve; });
      if (action === 'updateAccountSecurity') {
        return Promise.resolve({
          settings: { maskedEmail: '1••••6@qq.com', twoStep: false, loginNotices: false, mailReady: true },
        });
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.doneStep, 2);
  assert.equal(f.instance.data.maskedEmail, '1••••6@qq.com');

  const sendPromise = f.instance.continueTwoStep();
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.resending, true);
  assert.deepEqual(calls[0], { action: 'sendSecurityCode', input: { purpose: 'disable' } });

  resolveSend({ id: 'disable_otp', maskedEmail: '1••••6@qq.com', retryAt: time + 60_000, expiresAt: time + 300_000 });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);
  assert.equal(f.instance.data.resendSeconds, 60);

  f.instance.onCodeInput({ detail: { value: '246810' } });
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[1], {
    action: 'updateAccountSecurity',
    input: { operation: 'disable', verification: { disable: { id: 'disable_otp', code: '246810' } } },
  });
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.events[0].name, 'bound');
  assert.equal(f.events[0].detail.settings.twoStep, false);
  f.detach();
});

test('登录两步验证：先展示引导页，点继续验证立即滑入验证码页并后台发码，核验后直接完成登录', async () => {
  let time = 1_700_000_000_000;
  const calls = [];
  let resolveSend;
  const challenge = { token: 'login_ticket_1', maskedEmail: '1••••6@qq.com', expiresAt: time + 900_000 };
  const f = sheetFixture({
    mode: 'loginTwoStep',
    loginChallenge: challenge,
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      return new Promise(resolve => { resolveSend = resolve; });
    },
    async completeSecurityLogin(ch, verification, isCurrent) {
      assert.equal(ch, challenge);
      assert.equal(isCurrent(), true);
      calls.push({ action: 'completeSecurityLogin', input: JSON.parse(JSON.stringify(verification)) });
      return { _id: 'u_alice', nickname: 'Alice' };
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.maskedEmail, '1••••6@qq.com');

  const sendPromise = f.instance.continueTwoStep();
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.resending, true);
  assert.deepEqual(calls[0], { action: 'sendSecurityCode', input: { purpose: 'login', loginTicket: 'login_ticket_1' } });

  resolveSend({ id: 'login_otp', maskedEmail: '1••••6@qq.com', retryAt: time + 60_000, expiresAt: time + 300_000 });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);
  assert.equal(f.instance.data.resendSeconds, 60);

  f.instance.onCodeInput({ detail: { value: '888999' } });
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[1], {
    action: 'completeSecurityLogin',
    input: { login: { id: 'login_otp', code: '888999' } },
  });
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].name, 'loginsuccess');
  assert.equal(f.events[0].detail.user._id, 'u_alice');

  f.instance.openRecovery();
  assert.equal(f.events[1].name, 'recovery');
  f.detach();
});

test('邮箱登录：首页展示已绑定邮箱说明，点继续立即滑入验证码页并后台发码，单次核验通过直接登录成功', async () => {
  let time = 1_700_000_000_000;
  const calls = [];
  let resolveSend;
  const challenge = { token: 'email_login_ticket_1', maskedEmail: '2••••8@qq.com', method: 'email', expiresAt: time + 900_000 };
  const f = sheetFixture({
    mode: 'emailLogin',
    loggedIn: false,
    loginChallenge: challenge,
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      return new Promise(resolve => { resolveSend = resolve; });
    },
    async completeSecurityLogin(ch, verification, isCurrent) {
      assert.equal(ch, challenge);
      assert.equal(isCurrent(), true);
      calls.push({ action: 'completeSecurityLogin', input: JSON.parse(JSON.stringify(verification)) });
      return { _id: 'u_email_ok', nickname: 'Bob' };
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.maskedEmail, '2••••8@qq.com');

  const sendPromise = f.instance.continueTwoStep();
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.resending, true);
  assert.deepEqual(calls[0], { action: 'sendSecurityCode', input: { purpose: 'login', loginTicket: 'email_login_ticket_1' } });

  resolveSend({ id: 'email_login_otp', maskedEmail: '2••••8@qq.com', retryAt: time + 60_000, expiresAt: time + 300_000 });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);

  f.instance.onCodeInput({ detail: { value: '135790' } });
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[1], {
    action: 'completeSecurityLogin',
    input: { login: { id: 'email_login_otp', code: '135790' } },
  });
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].name, 'loginsuccess');
  assert.equal(f.events[0].detail.user._id, 'u_email_ok');

  f.instance.openRecovery();
  assert.equal(f.events[1].name, 'recovery');
  f.detach();
});

test('账号与安全页首屏预填当前会话的真实设置，首次无缓存时提示正在读取', () => {
  const security = { maskedEmail: '12***@qq.com', loginNotices: true, twoStep: true, mailReady: true };
  const cached = sectionFixture({ security, show: false });
  assert.equal(cached.page.data.security, security);
  assert.equal(cached.page.data.securityLoading, false);
  assert.equal(cached.page.data.canLogout, true);

  const cold = sectionFixture({ show: false });
  assert.equal(cold.page.data.security, null);
  assert.equal(cold.page.data.securityLoading, true);
  cold.page.onTwoStepSwitchChange();
  assert.equal(cold.toasts.at(-1), '正在读取账号设置');
  assert.equal(cold.page.data.emailBindOpen, false);
});

test('账号与安全页：未绑定直接打开绑定面板，已绑定直接打开解绑面板，两步验证滑块分别打开开启/关闭面板', async () => {
  const unbound = sectionFixture({
    security: { maskedEmail: '', twoStep: false, loginNotices: false, mailReady: true },
  });
  await Promise.resolve();
  await unbound.page.openSecurity({ currentTarget: { dataset: { action: 'emailBinding' } } });
  assert.equal(unbound.page.data.emailBindOpen, true);
  assert.equal(unbound.page.data.emailBindMode, 'bind');
  assert.deepEqual(unbound.navigated, []);

  unbound.page.onHide();
  assert.equal(unbound.page.data.emailBindOpen, true);

  unbound.page.onEmailBound({
    detail: { settings: { maskedEmail: '1••••9@qq.com', twoStep: false, loginNotices: false, mailReady: true } },
  });
  assert.equal(unbound.page.data.security.maskedEmail, '1••••9@qq.com');

  unbound.switchAccount({ maskedEmail: '', twoStep: false, loginNotices: false, mailReady: true });
  unbound.page.onShow();
  assert.equal(unbound.page.data.emailBindOpen, false);

  const bound = sectionFixture({
    security: { maskedEmail: '1••••9@qq.com', twoStep: false, loginNotices: false, mailReady: true },
  });
  await Promise.resolve();
  await bound.page.openSecurity({ currentTarget: { dataset: { action: 'emailBinding' } } });
  assert.equal(bound.page.data.emailBindOpen, true);
  assert.equal(bound.page.data.emailBindMode, 'unbind');
  assert.equal(bound.page.data.emailBindCurrentEmail, '1••••9@qq.com');
  assert.deepEqual(bound.navigated, []);

  bound.page.closeEmailBind();
  await bound.page.openSecurity({ currentTarget: { dataset: { action: 'loginTwoStep' } } });
  assert.equal(bound.page.data.emailBindOpen, true);
  assert.equal(bound.page.data.emailBindMode, 'enableTwoStep');

  bound.page.onEmailBound({
    detail: { settings: { maskedEmail: '1••••9@qq.com', twoStep: true, loginNotices: false, mailReady: true } },
  });
  bound.page.closeEmailBind();
  await bound.page.openSecurity({ currentTarget: { dataset: { action: 'loginTwoStep' } } });
  assert.equal(bound.page.data.emailBindOpen, true);
  assert.equal(bound.page.data.emailBindMode, 'disableTwoStep');
  assert.equal(bound.page.data.emailBindCurrentEmail, '1••••9@qq.com');

  bound.page.closeEmailBind();
  await bound.page.openSecurity({ currentTarget: { dataset: { action: 'recoverEmail' } } });
  assert.equal(bound.page.data.emailBindOpen, true);
  assert.equal(bound.page.data.emailBindMode, 'recovery');
  assert.equal(bound.page.data.emailBindCurrentEmail, '1••••9@qq.com');
  assert.deepEqual(bound.navigated, []);
});

test('无法访问原邮箱：新邮箱校验并提交人工审核，保留原邮箱脱敏、格式化有效期与复制编号', async () => {
  let time = Date.UTC(2026, 11, 7, 6, 8, 0);
  const expiresAt = time + 7 * 86400000;
  const calls = [];
  let resolveSend;
  const f = sheetFixture({
    mode: 'recovery',
    currentMaskedEmail: '1••••6@qq.com',
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'getSecurityRecovery') return Promise.resolve(null);
      if (action === 'sendSecurityCode') return new Promise(resolve => { resolveSend = resolve; });
      if (action === 'submitSecurityRecovery') {
        return Promise.resolve({ caseId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', status: 'pending', submittedAt: time, expiresAt });
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.originalMaskedEmail, '1••••6@qq.com');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.instance.data.step, 0);
  assert.deepEqual(calls[0], { action: 'getSecurityRecovery', input: {} });

  f.instance.onEmailInput({ detail: { value: '123' } });
  await f.instance.continueToVerify();
  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.emailError, '请输入有效的新 QQ 号');

  f.instance.onEmailInput({ detail: { value: '987654321' } });
  const sendPromise = f.instance.continueToVerify();
  assert.equal(f.instance.data.step, 1);
  assert.equal(f.instance.data.maskedEmail, '9••••1@qq.com');
  assert.equal(f.instance.data.originalMaskedEmail, '1••••6@qq.com');
  assert.deepEqual(calls[1], { action: 'sendSecurityCode', input: { purpose: 'recovery', email: '987654321@qq.com' } });

  resolveSend({ id: 'rec_otp_1', maskedEmail: '9••••1@qq.com', retryAt: time + 60_000, expiresAt: time + 300_000 });
  await sendPromise;
  assert.equal(f.instance.data.resending, false);

  f.instance.onCodeInput({ detail: { value: '314159' } });
  await f.instance.verifyAndSubmit();
  assert.deepEqual(calls[2], {
    action: 'submitSecurityRecovery',
    input: { email: '987654321@qq.com', verification: { recovery: { id: 'rec_otp_1', code: '314159' } } },
  });
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.instance.data.recoveryJustSubmitted, true);
  assert.equal(f.instance.data.recovery.caseId, 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(f.instance.data.recoveryExpiresText, '2026-12-14 14:08');
  assert.equal(f.events[0].name, 'submitted');

  f.instance.copyCase();
  assert.deepEqual(f.clipboard, ['a1b2c3d4e5f60718293a4b5c6d7e8f90']);
  assert.deepEqual(f.toasts, ['已复制申请编号']);
  f.detach();
});

test('无法访问原邮箱：登录两步验证上下文携带 loginTicket，已有待审直达状态页并在返回时静默同步审核结果', async () => {
  const time = Date.UTC(2026, 11, 7, 6, 0, 0);
  const challenge = { token: 'login_ticket_rec', maskedEmail: '2••••8@qq.com', expiresAt: time + 900_000 };
  const calls = [];
  let currentStatus = 'pending';
  const f = sheetFixture({
    mode: 'recovery',
    loggedIn: false,
    loginChallenge: challenge,
    now: () => time,
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'getSecurityRecovery') {
        return Promise.resolve({
          caseId: 'case_pending_01',
          status: currentStatus,
          submittedAt: time,
          expiresAt: time + 7 * 86400000,
        });
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls[0], { action: 'getSecurityRecovery', input: { loginTicket: 'login_ticket_rec' } });
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.instance.data.suppressSlide, true);
  assert.equal(f.instance.data.isRecoveryLogin, true);
  assert.equal(f.instance.data.recoveryJustSubmitted, false);
  assert.equal(f.instance.data.recovery.status, 'pending');
  assert.equal(f.instance.canGoBack(), false);

  currentStatus = 'approved';
  f.show();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(f.instance.data.recovery.status, 'approved');

  f.instance.completeApprovedRecovery();
  assert.equal(f.events.at(-1).name, 'reauth');
  f.detach();
});

test('无法访问原邮箱：首帧直接显示输入页，后台查询不打断已输入内容，已驳回可重新发起，并发待审自动同步', async () => {
  const calls = [];
  let readResult = { caseId: 'case_rejected_1', status: 'rejected', submittedAt: 1, expiresAt: 2 };
  const f = sheetFixture({
    mode: 'recovery',
    currentMaskedEmail: '3••••9@qq.com',
    securityRequest(action, input) {
      calls.push({ action, input: JSON.parse(JSON.stringify(input)) });
      if (action === 'getSecurityRecovery') {
        return Promise.resolve(readResult);
      }
      if (action === 'sendSecurityCode') {
        readResult = { caseId: 'case_raced_pending', status: 'pending', submittedAt: 1, expiresAt: 1_800_000_000_000 };
        return Promise.reject(Object.assign(new Error('已提交恢复申请，请等待审核'), { code: 'SECURITY_RECOVERY_PENDING' }));
      }
      throw new Error(`unexpected action: ${action}`);
    },
  });

  // 首帧无中间等待页，直接展示步骤 0
  assert.equal(f.instance.data.step, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.instance.data.recovery.status, 'rejected');

  f.instance.startNewRecovery();
  assert.equal(f.instance.data.step, 0);
  assert.equal(f.instance.data.suppressSlide, false);

  f.instance.onEmailInput({ detail: { value: '55667788' } });
  await f.instance.continueToVerify();
  assert.equal(f.instance.data.step, 2);
  assert.equal(f.instance.data.recovery.caseId, 'case_raced_pending');
  assert.equal(f.instance.data.recovery.status, 'pending');
  f.detach();

  // 若用户在后台检查返回前已开始输入，不应打断表单草稿
  let resolveBg;
  const f2 = sheetFixture({
    mode: 'recovery',
    currentMaskedEmail: '3••••9@qq.com',
    securityRequest: () => new Promise(resolve => { resolveBg = resolve; }),
  });
  assert.equal(f2.instance.data.step, 0);
  f2.instance.onEmailInput({ detail: { value: '123456' } });
  resolveBg({ caseId: 'old_rejected', status: 'rejected', submittedAt: 1, expiresAt: 2 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f2.instance.data.step, 0);
  assert.equal(f2.instance.data.qqNumber, '123456');
  f2.detach();
});

test('全屏恢复页结构与登录两步验证一致，返回先回退组件步骤，会话过期返回微信登录跳过验证页', () => {
  const verifyWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account-security/verify.wxml'), 'utf8');
  assert.match(verifyWxml, /mode="recovery"/);
  assert.match(verifyWxml, /id="recovery-sheet"/);

  let definition;
  let challenge = { token: 'tk_rec', maskedEmail: '4••••5@qq.com' };
  const navCalls = [];
  let goBackResult = true;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account-security/verify.js'), 'utf8'), {
    Page: value => { definition = value; },
    getCurrentPages: () => [
      { route: 'pages/login/index' },
      { route: 'pages/account-security/verify' },
      { route: 'pages/account-security/verify' },
    ],
    wx: {
      navigateBack: options => navCalls.push(['back', options?.delta || 1]),
      navigateTo: options => navCalls.push(['to', options.url]),
      setClipboardData: () => {},
    },
    require(name) {
      if (name === '../../services/user') {
        return {
          getLoginChallenge: () => challenge,
          cancelLoginChallenge: () => { challenge = null; },
          getSessionVersion: () => 1,
          getCachedAccountSecurity: () => null,
          getCachedUser: () => null,
          restore: () => Promise.resolve(null),
          getAccountSecurity: () => Promise.resolve({ maskedEmail: '' }),
        };
      }
      if (name === '../../utils/login-gate') return { openLoginPage: () => navCalls.push(['login']) };
      throw new Error(`unexpected require: ${name}`);
    },
  });
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(values) { Object.assign(this.data, values); },
    selectComponent(id) {
      assert.equal(id, '#recovery-sheet');
      return { goBack: () => goBackResult };
    },
  };
  page.onLoad({ mode: 'recovery' });
  page.onShow();
  assert.equal(page.data.isRecoveryFlow, true);
  assert.equal(page.data.loading, false);
  assert.equal(page.data.maskedEmail, '4••••5@qq.com');

  page.back();
  assert.deepEqual(navCalls, []);
  goBackResult = false;
  page.back();
  assert.deepEqual(navCalls, [['back', 1]]);

  page.onRecoveryReauth();
  assert.equal(page.data.needsLogin, true);
  page.retryLogin();
  assert.deepEqual(navCalls, [['back', 1], ['back', 2]]);
});

test('两步验证启用面板打开时先点亮开关，取消退场后恢复且确认后保持打开', async () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/settings/section.wxml'), 'utf8');
  const switchMarkup = wxml.match(/<liquid-glass-switch[\s\S]*?\/>/g).find(markup => markup.includes('aria-label="登录两步验证"'));
  const checked = new vm.Script(switchMarkup.match(/\bchecked="{{([^}]+)}}"/)[1]);
  const security = { maskedEmail: '1••••9@qq.com', twoStep: false, mailReady: true };
  const { page } = sectionFixture({ security });
  await Promise.resolve();
  const switchOn = () => checked.runInNewContext(page.data);

  assert.equal(switchOn(), false);
  page.onTwoStepSwitchChange();
  assert.equal(switchOn(), true);
  assert.equal(page.data.security.twoStep, false);

  const cancelled = sheetFixture({ mode: 'enableTwoStep', securityRequest: () => assert.fail('取消不应提交设置') });
  cancelled.instance.close();
  assert.deepEqual(cancelled.events, []);
  assert.equal(switchOn(), true);
  cancelled.flushTimeouts();
  assert.equal(cancelled.events.at(-1).name, 'close');
  page.closeEmailBind();
  assert.equal(switchOn(), false);

  page.onTwoStepSwitchChange();
  const confirmed = sheetFixture({ mode: 'enableTwoStep', securityRequest: async () => ({ settings: { ...security, twoStep: true } }) });
  await confirmed.instance.continueTwoStep();
  assert.equal(confirmed.events.at(-1).name, 'bound');
  page.onEmailBound(confirmed.events.at(-1));
  confirmed.instance.close();
  confirmed.flushTimeouts();
  page.closeEmailBind();
  assert.equal(switchOn(), true);
});

test('苹果点阵圆环与所有主题蓝 SVG 图标资源完整且规格统一，双层圆环内顺外逆旋转', () => {
  for (const ringName of ['apple-dot-ring.svg', 'apple-dot-ring-outer.svg', 'apple-dot-ring-inner.svg']) {
    const ring = fs.readFileSync(path.join(__dirname, '../miniprogram/images/interface', ringName), 'utf8');
    assert.match(ring, /viewBox="0 0 100 100"/, ringName);
    assert.match(ring, /<circle/, ringName);
  }
  const sheetWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/components/email-bind-sheet/index.wxml'), 'utf8');
  const sheetWxss = fs.readFileSync(path.join(__dirname, '../miniprogram/components/email-bind-sheet/index.wxss'), 'utf8');
  assert.doesNotMatch(sheetWxml, /正在获取恢复状态/);
  assert.doesNotMatch(sheetWxml, /apple-dot-ring\.svg/);
  assert.match(sheetWxml, /apple-dot-ring-outer\.svg/);
  assert.match(sheetWxml, /apple-dot-ring-inner\.svg/);
  assert.match(sheetWxss, /\.email-bind-hero-ring\.is-outer[\s\S]*email-bind-ring-ccw/);
  assert.match(sheetWxss, /\.email-bind-hero-ring\.is-inner[\s\S]*email-bind-ring-cw/);

  const verifyWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account-security/verify.wxml'), 'utf8');
  const verifyWxss = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account-security/verify.wxss'), 'utf8');
  assert.doesNotMatch(verifyWxml, /apple-dot-ring\.svg/);
  assert.match(verifyWxml, /apple-dot-ring-outer\.svg/);
  assert.match(verifyWxml, /apple-dot-ring-inner\.svg/);
  assert.match(verifyWxss, /\.security-state-hero-ring\.is-outer[\s\S]*security-state-ring-ccw/);
  assert.match(verifyWxss, /\.security-state-hero-ring\.is-inner[\s\S]*security-state-ring-cw/);

  for (const name of ['mail-blue.svg', 'shield-blue.svg', 'shield-alert-blue.svg', 'shield-check-blue.svg', 'check-circle-blue.svg', 'alert-circle-blue.svg']) {
    const svg = fs.readFileSync(path.join(__dirname, '../miniprogram/images/interface', name), 'utf8');
    assert.match(svg, /viewBox="0 0 24 24"/, name);
    assert.match(svg, /stroke="#4775FA"/, name);
    assert.match(svg, /stroke-width="2"/, name);
  }
  for (const name of ['mail-ring.svg', 'shield-ring.svg', 'shield-alert-ring.svg', 'shield-check-ring.svg', 'check-circle-ring.svg', 'alert-circle-ring.svg']) {
    const svg = fs.readFileSync(path.join(__dirname, '../miniprogram/images/interface', name), 'utf8');
    assert.match(svg, /viewBox="0 0 24 24"/, name);
    assert.match(svg, /stroke="#8BB0FC"/, name);
    assert.match(svg, /stroke-width="2"/, name);
  }
});
