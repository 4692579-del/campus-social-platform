const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loginPageFixture({ loginImpl = async () => ({ _id: 'u_1', nickname: '测试同学' }), loginWithEmailImpl = async () => ({ token: 'tk_email', maskedEmail: '1••••6@qq.com', method: 'email' }), challenge = null, returnPage = null, options = {} } = {}) {
  let definition;
  const calls = [];
  let activeChallenge = challenge;
  const pages = returnPage ? [returnPage, {}] : [{}];
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/login/index.js', 'utf8'), {
    Page(value) { definition = value; },
    require(name) {
      if (name === '../../shell/navigation') return { openTab: ({ url }) => calls.push(['switchTab', url]) };
      if (name === '../../services/user') return {
        login: loginImpl,
        loginWithEmail: loginWithEmailImpl,
        getLoginChallenge: () => activeChallenge,
        cancelLoginChallenge: item => { if (item === activeChallenge) { activeChallenge = null; calls.push(['cancelChallenge']); } },
      };
      if (name === '../../utils/post-view') return { nav: page => page.setData({ navTop: 44, navButtonHeight: 32, navHeight: 84 }) };
      if (name === '../../utils/glass-dialog') return { showGlassModal() {} };
      throw new Error('Unexpected require: ' + name);
    },
    getCurrentPages: () => pages,
    wx: {
      showToast: item => calls.push(['toast', item.title]),
      navigateTo: options => calls.push(['navigateTo', options.url, options]),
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
  return { page, calls };
}

test('登录页照片墙、白色登录按钮、Cui 入场和小人头弹跳资源完整', () => {
  const appConfig = JSON.parse(fs.readFileSync('miniprogram/app.json', 'utf8'));
  const loginPackage = appConfig.subpackages.find(pack => pack.root === 'pages/login');
  assert.ok(loginPackage?.pages.includes('index'));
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

test('登录页未勾选协议时拦截登录并抖动提示，勾选后登录成功返回来源页，失败显示错误', async () => {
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
  assert.deepEqual(received, [['success', 'u_1']]);
  assert.deepEqual(ok.calls, [
    ['toast', '请先阅读并同意服务协议和隐私保护指引'],
    ['toast', '登录成功'],
    ['back'],
  ]);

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

  f.calls[0][2].events.securityLoginSuccess({ _id: 'u_verified' });
  f.page.onShow();
  assert.deepEqual(received, ['u_verified']);
  assert.deepEqual(f.calls.slice(1), [['toast', '登录成功'], ['back']]);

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

  bound.calls[0][2].events.securityLoginSuccess({ _id: 'u_email_user' });
  bound.page.onShow();
  assert.deepEqual(received, ['u_email_user']);
  assert.deepEqual(bound.calls.slice(1), [['toast', '登录成功'], ['back']]);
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
