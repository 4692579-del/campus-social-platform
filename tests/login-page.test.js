const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const onboardingUrl = '/pages/onboarding/index?mode=production';

function loginPageFixture({ loginImpl = async () => ({ _id: 'u_1', nickname: '测试同学' }), existing = false, loginWithEmailImpl = async () => ({ token: 'tk_email', maskedEmail: '1••••6@qq.com', method: 'email' }), challenge = null, returnPage = null, options = {}, failFirstRedirect = false, loadPackage } = {}) {
  let definition;
  const calls = [];
  let activeChallenge = challenge;
  let attempt;
  let signedIn;
  const pages = returnPage ? [returnPage, {}] : [{}];
  const loadModule = Object.assign(name => {
    if (name === '../../shell/navigation') return { openTab: ({ url }) => calls.push(['switchTab', url]) };
    if (name === '../../services/user') return {
      login: async options => {
        assert.equal(options.deferSession, true);
        const user = await loginImpl();
        if (existing) signedIn = user;
        else attempt = { user };
        return user;
      },
      loginWithEmail: loginWithEmailImpl,
      getCachedUser: () => signedIn,
      getOnboardingLogin: () => attempt,
      isOnboardingLogin: value => value === attempt,
      cancelOnboardingLogin: value => { if (value === attempt) attempt = null; },
      getSessionVersion: () => 1,
      getLoginChallenge: () => activeChallenge,
      cancelLoginChallenge: item => { if (item === activeChallenge) { activeChallenge = null; calls.push(['cancelChallenge']); } },
    };
    if (name === '../../utils/post-view') return { nav: page => page.setData({ navTop: 44, navButtonHeight: 32, navHeight: 84 }) };
    if (name === '../../utils/glass-dialog') return { showGlassModal() {} };
    throw new Error('Unexpected require: ' + name);
  }, { async: loadPackage });
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/login/index.js', 'utf8'), {
    Page(value) { definition = value; },
    require: loadModule,
    getCurrentPages: () => pages,
    wx: {
      showToast: item => calls.push(['toast', item.title]),
      navigateTo: options => {
        calls.push(['navigateTo', options.url, options]);
        if (options.url === onboardingUrl && failFirstRedirect) {
          failFirstRedirect = false;
          options.fail();
        }
      },
      navigateBack: ({ fail } = {}) => {
        if (pages.length > 1) calls.push(['back']);
        else fail?.();
      },
      switchTab: ({ url }) => calls.push(['switchTab', url]),
    },
  });
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(values) { Object.assign(this.data, values); },
  };
  page.onLoad(options);
  return { page, calls, completeVerification: user => { signedIn = user; } };
}

test('登录页照片墙、白色登录按钮、Cui 入场和小人头弹跳资源完整', () => {
  const appConfig = JSON.parse(fs.readFileSync('miniprogram/app.json', 'utf8'));
  const loginConfig = JSON.parse(fs.readFileSync('miniprogram/pages/login/index.json', 'utf8'));
  assert.ok(appConfig.pages.includes('pages/login/index'));
  assert.deepEqual(appConfig.preloadRule['pages/login/index'], { network: 'all', packages: ['onboarding'] });
  assert.equal(loginConfig.usingComponents?.['login-photo-wall'], undefined);
  for (const file of [
    'miniprogram/images/login/wechat-icon.png',
    'miniprogram/images/login/cui-logo-body.svg',
    'miniprogram/images/login/cui-logo-head.svg',
    'miniprogram/pages/login/photo-wall.jpg',
  ]) {
    assert.ok(fs.existsSync(file), file + ' must exist');
  }
  const wxml = fs.readFileSync('miniprogram/pages/login/index.wxml', 'utf8');
  assert.match(wxml, /<navigation-back/);
  assert.match(wxml, /cui-logo-body\.svg/);
  assert.match(wxml, /cui-logo-head\.svg/);
  assert.match(wxml, /wechat-icon\.png/);
  assert.equal(wxml.match(/src="\/pages\/login\/photo-wall\.jpg"/g)?.length, 2);
  const wxss = fs.readFileSync('miniprogram/pages/login/index.wxss', 'utf8');
  const buttonStyle = wxss.match(/\.login-footer button\.login-wechat-button\s*\{([^}]+)\}/)?.[1];
  assert.match(buttonStyle, /background:\s*#ffffff;/);
  assert.match(buttonStyle, /\bwidth:\s*640rpx;/);
  assert.match(buttonStyle, /\bheight:\s*82rpx;/);
  assert.match(wxss, /@keyframes login-photo-scroll/);
  assert.match(wxss, /@keyframes login-logo-rise/);
  assert.match(wxss, /@keyframes login-head-hop/);
  assert.match(wxss, /@keyframes login-button-rise/);
});

test('引导分包加载期间保留登录页，失败后使用同一次验证结果重试', async () => {
  const requests = [];
  let logins = 0;
  const { page, calls } = loginPageFixture({
    loginImpl: async () => { logins++; return { _id: 'u_1' }; },
    loadPackage: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  });
  page.onReady();
  page.toggleAgreement();
  const login = page.login();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(page.data.openingOnboarding, true);
  assert.deepEqual(calls, []);

  requests[0].reject(new Error('下载失败'));
  await login;
  assert.equal(page.data.openingOnboarding, false);
  assert.match(page.data.error, /引导暂时无法加载/);
  const retry = page.login();
  assert.equal(requests.length, 2);
  assert.deepEqual(calls, []);
  requests[1].resolve();
  await retry;
  assert.equal(logins, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['navigateTo', onboardingUrl]);
});

test('登录页未勾选协议时拦截登录，微信登录成功后进入完整引导', async () => {
  const received = [];
  const returnPage = {
    onLoginPageSuccess: user => received.push(['success', user._id]),
    onLoginPageCancel: () => received.push(['cancel']),
  };
  const ok = loginPageFixture({ returnPage });
  await ok.page.login();
  assert.equal(ok.page.data.agreementShaking, true);
  assert.deepEqual(received, []);
  assert.deepEqual(ok.calls, [['toast', '请先阅读并同意服务协议和隐私保护指引']]);
  ok.page.toggleAgreement();
  assert.equal(ok.page.data.agreed, true);
  await ok.page.login();
  assert.deepEqual(received, []);
  assert.deepEqual(ok.calls.map(call => call.slice(0, 2)), [
    ['toast', '请先阅读并同意服务协议和隐私保护指引'],
    ['navigateTo', onboardingUrl],
  ]);
  ok.calls[1][2].events.onboardingLoginSuccess({ _id: 'u_1' });
  assert.deepEqual(received, [['success', 'u_1']]);

  const failed = loginPageFixture({
    returnPage,
    loginImpl: async () => { throw new Error('网络异常'); },
  });
  failed.page.toggleAgreement();
  await failed.page.login();
  assert.equal(failed.page.data.error, '网络异常');
  assert.equal(failed.page.data.loading, false);
  assert.deepEqual(failed.calls, []);
});

test('新用户的引导跳转失败后可以使用本次临时会话重试', async () => {
  let signsIn = 0;
  const f = loginPageFixture({
    failFirstRedirect: true,
    loginImpl: async () => { signsIn++; return { _id: 'new-user' }; },
  });
  f.page.toggleAgreement();
  await f.page.login();
  assert.match(f.page.data.error, /新手引导打开失败/);
  await f.page.login();
  assert.equal(signsIn, 1);
  assert.deepEqual(f.calls.map(call => call.slice(0, 2)), [['navigateTo', onboardingUrl], ['navigateTo', onboardingUrl]]);
});

test('已有账号微信登录后直接进首页，且无需等待引导分包', async () => {
  const received = [];
  const f = loginPageFixture({
    existing: true,
    returnPage: { onLoginPageSuccess: user => received.push(user._id) },
    loadPackage: () => new Promise(() => {}),
  });
  f.page.toggleAgreement();
  await f.page.login();
  assert.deepEqual(f.calls, [['switchTab', '/pages/home/index']]);
  assert.deepEqual(received, ['u_1']);
  assert.equal(f.page.data.openingOnboarding, false);
});

test('登录页返回键通知取消并返回来源页；来自个人主页时直接回首页', () => {
  const events = [];
  const returnPage = { onLoginPageCancel: () => events.push('cancel') };
  const normal = loginPageFixture({ returnPage });
  normal.page.goBack();
  assert.deepEqual(events, ['cancel']);
  assert.deepEqual(normal.calls, [['back']]);

  const fromProfile = loginPageFixture({ returnPage, options: { from: 'profile' } });
  fromProfile.page.goBack();
  assert.deepEqual(fromProfile.calls, [['switchTab', '/pages/home/index']]);
});

test('登录页触发两步验证时跳转全屏验证页，核验通过后返回完成登录，页面结构使用全屏白色布局', async () => {
  const received = [];
  const returnPage = { onLoginPageSuccess: user => received.push(user._id) };
  const challenge = { token: 'tk_1', maskedEmail: '1••••6@qq.com' };
  const f = loginPageFixture({
    returnPage,
    challenge,
    loginImpl: async () => { throw Object.assign(new Error('请完成邮箱两步验证'), { code: 'SECURITY_LOGIN_CHALLENGE' }); },
  });
  f.page.toggleAgreement();
  await f.page.login();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], 'navigateTo');
  assert.equal(f.calls[0][1], '/pages/account-security/verify?mode=login');

  const verified = { _id: 'u_verified' };
  f.completeVerification(verified);
  f.calls[0][2].events.securityLoginSuccess(verified);
  f.page.onShow();
  assert.deepEqual(f.calls[1], ['switchTab', '/pages/home/index']);
  assert.deepEqual(received, ['u_verified']);

  const verifyWxml = fs.readFileSync('miniprogram/pages/account-security/verify.wxml', 'utf8');
  assert.match(verifyWxml, /mode="loginTwoStep"/);
  assert.match(verifyWxml, /mode="emailLogin"/);
  assert.match(verifyWxml, /full-screen="\{\{true\}\}"/);
  assert.match(verifyWxml, /<navigation-header title="" bind:back="back" \/>/);
});

test('登录页邮箱登录按钮为深灰色、图标统一靠左、带「或」分隔线；未绑邮箱提示，已绑直达邮箱登录页', async () => {
  assert.ok(fs.existsSync('miniprogram/images/login/qq-icon.png'), 'qq-icon.png must exist');
  const wxml = fs.readFileSync('miniprogram/pages/login/index.wxml', 'utf8');
  assert.match(wxml, /qq-icon\.png/);
  assert.match(wxml, /login-divider-text[^>]*>或</);
  assert.match(wxml, /class="login-email-button"/);
  const wxss = fs.readFileSync('miniprogram/pages/login/index.wxss', 'utf8');
  assert.match(wxss, /\.login-wechat-icon,\s*\.login-email-icon\s*\{[^}]*position:\s*absolute;[^}]*left:\s*32rpx;/);
  assert.match(wxss, /\.login-footer button\.login-email-button\s*\{[^}]*background:\s*#2c2c2e;/);

  // 未勾选协议拦截
  const unchecked = loginPageFixture();
  await unchecked.page.loginWithEmail();
  assert.equal(unchecked.page.data.agreementShaking, true);
  assert.deepEqual(unchecked.calls, [['toast', '请先阅读并同意服务协议和隐私保护指引']]);

  // 未绑定邮箱提示「绑定邮箱后可使用」
  const unbound = loginPageFixture({
    loginWithEmailImpl: async () => { throw Object.assign(new Error('绑定邮箱后可使用'), { code: 'SECURITY_NO_EMAIL' }); },
  });
  unbound.page.toggleAgreement();
  await unbound.page.loginWithEmail();
  assert.deepEqual(unbound.calls, [['toast', '绑定邮箱后可使用']]);
  assert.equal(unbound.page.data.error, '');

  // 已绑定邮箱直接跳转邮箱登录页，验证通过即完成登录
  const received = [];
  const returnPage = { onLoginPageSuccess: user => received.push(user._id) };
  const bound = loginPageFixture({ returnPage });
  bound.page.toggleAgreement();
  await bound.page.loginWithEmail();
  assert.equal(bound.calls[0][0], 'navigateTo');
  assert.equal(bound.calls[0][1], '/pages/account-security/verify?mode=emailLogin');

  const verified = { _id: 'u_email_user' };
  bound.completeVerification(verified);
  bound.calls[0][2].events.securityLoginSuccess(verified);
  bound.page.onShow();
  assert.deepEqual(bound.calls[1], ['switchTab', '/pages/home/index']);
  assert.deepEqual(received, ['u_email_user']);
});

test('全局 loading-spinner 旋转图标注册完整，用户可见页面不再使用静态加载省略号', () => {
  const path = require('node:path');
  const appConfig = JSON.parse(fs.readFileSync('miniprogram/app.json', 'utf8'));
  assert.equal(appConfig.usingComponents['loading-spinner'], '/components/loading-spinner/index');
  for (const tone of ['dark', 'light', 'muted', 'primary']) {
    const svg = `miniprogram/images/interface/loading-spinner-${tone}.svg`;
    assert.ok(fs.existsSync(svg), svg + ' must exist');
    assert.match(fs.readFileSync(svg, 'utf8'), /stroke-linecap="round"/);
  }
  const spinnerCss = fs.readFileSync('miniprogram/components/loading-spinner/index.wxss', 'utf8');
  assert.match(spinnerCss, /@keyframes cui-spinner-rotate/);
  const loginWxml = fs.readFileSync('miniprogram/pages/login/index.wxml', 'utf8');
  assert.match(loginWxml, /<loading-spinner[^>]*tone="dark"/);
  assert.match(loginWxml, /<loading-spinner[^>]*tone="light"/);
  assert.doesNotMatch(loginWxml, /…/);

  function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (entry.name.endsWith('.wxml')) out.push(full);
    }
    return out;
  }
  for (const file of walk('miniprogram')) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /…/, `${file} 不应保留静态加载省略号`);
  }
});
