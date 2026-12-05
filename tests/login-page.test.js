const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loginPageFixture({ loginImpl = async () => ({ _id: 'u_1', nickname: '测试同学' }), returnPage = null, options = {} } = {}) {
  let definition;
  const calls = [];
  const pages = returnPage ? [returnPage, {}] : [{}];
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/login/index.js', 'utf8'), {
    Page(value) { definition = value; },
    require(name) {
      if (name === '../../shell/navigation') return { openTab: ({ url }) => calls.push(['switchTab', url]) };
      if (name === '../../services/user') return { login: loginImpl };
      if (name === '../../utils/post-view') return { nav: page => page.setData({ navTop: 44, navButtonHeight: 32, navHeight: 84 }) };
      if (name === '../../utils/glass-dialog') return { showGlassModal() {} };
      throw new Error('Unexpected require: ' + name);
    },
    getCurrentPages: () => pages,
    wx: {
      showToast: item => calls.push(['toast', item.title]),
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
