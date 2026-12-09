const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./helpers/certification-fixture');
const { SECURITY, AUDIT, RECOVERIES } = require('../cloudfunctions/userServiceNode20/account-security');
const { createSecurityMailer, deliverSecurityMail, mailFailureCategory, queueSecurityMail, renderMail } = require('../cloudfunctions/userServiceNode20/security-mail');

const OUTBOX = 'security_mail_outbox';
const QQ = '123456789@qq.com';
const QQ2 = '987654321@qq.com';
const MINUTE = 60000;

test('旧云函数运行时在 SMTP 调用前被拦截，验证请求不消耗发送额度', async () => {
  const env = { CUI_SMTP_USER: 'sender@example.test', CUI_SMTP_PASS: 'local-test-placeholder' };
  const mailer = createSecurityMailer(env, '16.13.0');
  assert.equal(mailer.readiness(), 'SMTP_RUNTIME_UNSUPPORTED');
  assert.equal(mailer.ready(), false);
  assert.equal(createSecurityMailer(env, '20.19.0').ready(), true);
  assert.equal(createSecurityMailer({}, '20.19.0').readiness(), 'NOT_CONFIGURED');
  assert.equal(mailFailureCategory({ category: 'provider raw error' }), 'SMTP_UNCONFIRMED');
  const f = fixture({ tables: [SECURITY, AUDIT, RECOVERIES, OUTBOX], security: { secret: '9a'.repeat(32), mailer } });
  const { session } = await f.handle({ action: 'login' }, f.alice);
  const result = await f.handle({ action: 'sendSecurityCode', purpose: 'bind', email: QQ, sessionToken: session.token }, f.alice);
  assert.equal(result.code, 'SECURITY_NOT_READY');
  assert.equal((await f.db.collection(SECURITY).where({}).count()).total, 0);
  assert.deepEqual(await deliverSecurityMail(null, mailer), { processed: 0 });
});

function setup() {
  let time = Date.UTC(2026, 11, 5, 2);
  const emails = [];
  const controls = { unavailable: false };
  const f = fixture({
    tables: [SECURITY, AUDIT, RECOVERIES, OUTBOX], rejectImmutableId: true,
    security: { secret: '9a'.repeat(32), now: () => time, mailer: {
      ready: () => true,
      send: async message => {
        if (controls.unavailable) throw new Error('temporary transport failure');
        emails.push(message);
      },
    } },
    getPrivateMediaUrls: async files => files.map(fileID => ({ fileID, tempFileURL: 'https://example.test/short-lived' })),
  });
  f.hooks.serialTransactionReads = true;
  const call = (action, input = {}, identity = f.alice) => f.handle({ action, ...input }, identity);
  async function send(purpose, input, identity) {
    const result = await call('sendSecurityCode', { ...input, purpose }, identity);
    assert.equal(result.success, true, result.message);
    const mail = emails.find(item => item.id === result.security.id);
    assert.ok(mail);
    assert.equal(result.security.id, mail.id);
    assert.match(mail.code, /^[0-9]{6}$/);
    assert.equal(result.security.expiresAt - time, 5 * MINUTE);
    assert.equal(Object.values(result.security).includes(mail.code), false);
    return { id: mail.id, code: mail.code };
  }
  async function operation(name, input, purposes, identity) {
    const verification = {};
    for (const purpose of purposes) verification[purpose] = await send(purpose, input, identity);
    return call('updateAccountSecurity', { operation: name, ...input, verification }, identity);
  }
  async function bound(identity = f.alice, email = QQ) {
    const login = await call('login', {}, identity);
    assert.ok(login.user.accountId);
    const response = await operation('bind', { email, sessionToken: login.session.token }, ['bind'], identity);
    assert.equal(response.success, true, response.message);
    return { user: login.user, sessionToken: response.security.session.token };
  }
  return { ...f, call, send, operation, bound, emails, controls, advance: ms => { time += ms; }, now: () => time };
}

test('引导会话只能调用引导接口，退出撤销后不能转正，登录邮件在完成后入队', async () => {
  const f = setup();
  const { sessionToken } = await f.bound();
  const notices = await f.call('updateAccountSecurity', { operation: 'loginNotices', enabled: true, sessionToken });
  assert.equal(notices.success, true);
  const loginMailCount = async () => (await f.db.collection(OUTBOX).where({ type: 'login' }).count()).total;
  for (const email of [false, true]) {
    const before = await loginMailCount();
    const start = async () => {
      if (!email) return f.call('login', { deferSession: true });
      const { challenge } = await f.call('login', { method: 'email' });
      const input = { loginTicket: challenge.token };
      const login = await f.send('login', input);
      return f.call('completeSecurityLogin', { ...input, deferSession: true, verification: { login } });
    };
    const first = await start();
    assert.equal(first.success, true);
    const pending = { sessionToken: first.session.token };
    assert.equal((await f.call('getProfile', pending)).success, true);
    assert.equal((await f.call('getAccountSecurity', pending)).code, 'SECURITY_REAUTH_REQUIRED');
    assert.equal((await f.call('confirmOnboardingLogin', pending)).code, 'SECURITY_REAUTH_REQUIRED');
    assert.equal((await f.call('revokeSecuritySession', pending)).security.revoked, true);
    assert.equal((await f.call('completeOnboardingLogin', pending)).code, 'SECURITY_REAUTH_REQUIRED');
    assert.equal(await loginMailCount(), before);

    f.advance(30 * MINUTE);
    const second = await start();
    const attempt = { sessionToken: second.session.token };
    const activated = await f.call('completeOnboardingLogin', attempt);
    assert.equal(activated.success, true);
    assert.deepEqual((await f.call('completeOnboardingLogin', attempt)).security.session, activated.security.session);
    assert.equal(await loginMailCount(), before);
    const verified = { sessionToken: activated.security.session.token };
    assert.equal((await f.call('getAccountSecurity', verified)).success, true);
    assert.equal((await f.call('confirmOnboardingLogin', verified)).success, true);
    assert.equal(await loginMailCount(), before + 1);
    assert.equal((await f.call('revokeSecuritySession', attempt)).success, true);
    assert.equal((await f.call('getProfile', verified)).code, 'SECURITY_REAUTH_REQUIRED');
    f.advance(30 * MINUTE);
  }
});

test('新账号退出后仍需引导，到达末页确认后可跨设备直接登录，历史账号直接登录', async () => {
  const f = setup();
  const policy = { deferSession: true, onboarding: 'first-login' };
  const legacy = await f.call('login', {}, f.bob);
  assert.equal(f.users.get(legacy.user._id).onboardingPending, undefined);
  assert.equal((await f.call('login', policy, f.bob)).onboardingRequired, false);

  const [first, concurrent] = await Promise.all([f.call('login', policy), f.call('login', policy)]);
  assert.equal(first.success, true);
  assert.equal(first.onboardingRequired, true);
  assert.equal(concurrent.onboardingRequired, true);
  assert.equal(first.user._id, concurrent.user._id);
  assert.equal(first.user.accountId, concurrent.user.accountId);
  assert.equal((await f.call('getProfile', { securityClient: true, restoreOwner: first.user._id })).code, 'SECURITY_REAUTH_REQUIRED');
  const pending = { sessionToken: first.session.token };
  assert.equal((await f.call('getProfile', pending)).success, true);
  const prepared = await f.call('completeOnboardingLogin', pending);
  const unconfirmed = { sessionToken: prepared.security.session.token };
  assert.equal((await f.call('getAccountSecurity', unconfirmed)).code, 'SECURITY_REAUTH_REQUIRED');
  assert.equal((await f.call('revokeSecuritySession', pending)).success, true);
  assert.equal((await f.call('confirmOnboardingLogin', unconfirmed)).code, 'SECURITY_REAUTH_REQUIRED');

  const interrupted = await f.call('completeOnboardingLogin', { sessionToken: concurrent.session.token });
  assert.equal(interrupted.success, true);
  f.advance(15 * MINUTE);
  assert.equal((await f.call('confirmOnboardingLogin', { sessionToken: interrupted.security.session.token })).code, 'SECURITY_REAUTH_REQUIRED');

  const retry = await f.call('login', policy);
  assert.equal(retry.user._id, first.user._id);
  assert.equal(retry.onboardingRequired, true);
  const activated = await f.call('completeOnboardingLogin', { sessionToken: retry.session.token });
  const confirmed = { sessionToken: activated.security.session.token };
  assert.equal((await f.call('confirmOnboardingLogin', confirmed)).security.confirmed, true);
  assert.equal((await f.call('confirmOnboardingLogin', confirmed)).security.confirmed, true);
  assert.equal((await f.call('getAccountSecurity', confirmed)).success, true);
  const returning = await f.call('login', policy);
  assert.equal(returning.onboardingRequired, false);
  assert.equal((await f.call('getAccountSecurity', { sessionToken: returning.session.token })).success, true);
});

test('已有账号完成邮箱验证码或微信两步验证后直接获得正式会话', async () => {
  const f = setup();
  const { sessionToken } = await f.bound();
  const enabled = await f.operation('enable', { sessionToken }, ['enable']);
  assert.equal(enabled.success, true);
  const policy = { deferSession: true, onboarding: 'first-login' };
  for (const method of ['email', 'wechat']) {
    const { challenge } = await f.call('login', { ...policy, method });
    assert.ok(challenge?.token);
    const input = { loginTicket: challenge.token };
    const login = await f.send('login', input);
    const result = await f.call('completeSecurityLogin', { ...policy, ...input, verification: { login } });
    assert.equal(result.success, true);
    assert.equal(result.onboardingRequired, false);
    assert.equal((await f.call('getAccountSecurity', { sessionToken: result.session.token })).success, true);
    f.advance(MINUTE);
  }
});

test('绑定仅返回脱敏状态，跨账号会话和验证码都无效，并发绑定由唯一占用保护', async () => {
  const f = setup();
  const alice = await f.call('login');
  const bob = await f.call('login', {}, f.bob);
  const first = { email: '123456789@QQ.COM', sessionToken: alice.session.token };
  const second = { email: QQ, sessionToken: bob.session.token };
  const bindA = await f.send('bind', first);
  const otp = (await f.db.collection(SECURITY).doc(`otp_${alice.user._id}_bind`).get()).data;
  assert.match(otp.hash, /^[a-f0-9]{64}$/);
  assert.ok(!Object.values(otp).includes(bindA.code));
  assert.equal((await f.call('getProfile', { sessionToken: first.sessionToken }, f.bob)).code, 'SECURITY_REAUTH_REQUIRED');
  const bindB = await f.send('bind', second, f.bob);
  const [a, b] = await Promise.all([
    f.call('updateAccountSecurity', { ...first, operation: 'bind', verification: { bind: bindA } }),
    f.call('updateAccountSecurity', { ...second, operation: 'bind', verification: { bind: bindB } }, f.bob),
  ]);
  assert.equal(a.security.settings.maskedEmail, '1••••9@qq.com');
  assert.equal(a.security.settings.twoStep, false);
  assert.equal(b.code, 'SECURITY_EMAIL_UNAVAILABLE');
  assert.equal((await f.call('getProfile', { sessionToken: first.sessionToken })).code, 'SECURITY_REAUTH_REQUIRED');
  assert.equal((await f.call('getAccountSecurity', { sessionToken: a.security.session.token })).security.maskedEmail, '1••••9@qq.com');
  assert.equal((await f.db.collection(OUTBOX).where({ type: 'bound' }).get()).data.length, 1);
});

test('两步验证阻止直调业务接口，保留公开浏览，正确验证码只颁发一次完整会话', async () => {
  const f = setup();
  const { user, sessionToken } = await f.bound();
  f.advance(MINUTE);
  const enabled = await f.operation('enable', { sessionToken }, ['enable']);
  assert.equal(enabled.security.settings.twoStep, true);
  const pending = await f.call('login');
  assert.equal(pending.user, undefined);
  assert.equal(pending.session, undefined);
  for (const action of ['getProfile', 'getCertification', 'getAdminDashboard', 'listBrowsingHistory',
    'listSquareBookmarkedPosts', 'getAIUsage', 'updateProfile', 'getPrivateMediaUrls']) {
    assert.equal((await f.call(action, { loginTicket: pending.challenge.token })).code, 'SECURITY_REAUTH_REQUIRED', action);
  }
  assert.equal((await f.call('listSquarePosts')).success, true);
  assert.equal((await f.call('listSquarePosts', { personalize: true })).code, 'SECURITY_REAUTH_REQUIRED');
  f.advance(MINUTE);
  const input = { loginTicket: pending.challenge.token };
  const login = await f.send('login', input);
  const result = await f.call('completeSecurityLogin', { ...input, verification: { login } });
  assert.equal(result.user._id, user._id);
  assert.equal(result.user.accountId, user.accountId);
  assert.match(result.session.token, /\./);
  assert.equal((await f.call('completeSecurityLogin', { ...input, verification: { login } })).code, 'SECURITY_CODE_EXPIRED');
  const auth = { sessionToken: result.session.token };
  assert.equal((await f.call('getProfile', auth)).user._id, user._id);
  const file = `cloud://test.bucket/square-uploads/${user._id}/draft-1.jpg`;
  assert.equal((await f.call('getPrivateMediaUrls', { ...auth, fileList: [file] })).privateMedia[0].fileID, file);
  assert.equal((await f.call('getPrivateMediaUrls', { ...auth, fileList: [file.replace('test.', 'other.')] })).code, 'FORBIDDEN');
  assert.equal((await f.call('revokeSecuritySession', auth)).security.revoked, true);
  assert.equal((await f.call('getProfile', auth)).code, 'SECURITY_REAUTH_REQUIRED');
});

test('绑定邮箱后开启两步验证无需验证码，未绑定拒绝开启，关闭两步验证仍必须核验邮箱验证码', async () => {
  const f = setup();
  const unbound = await f.call('login');
  assert.equal((await f.call('updateAccountSecurity', { sessionToken: unbound.session.token, operation: 'enable' })).code, 'SECURITY_NO_EMAIL');
  const { sessionToken } = await f.bound();
  const enabled = await f.call('updateAccountSecurity', { sessionToken, operation: 'enable' });
  assert.equal(enabled.success, true);
  assert.equal(enabled.security.settings.twoStep, true);
  const auth = { sessionToken: enabled.security.session.token };
  assert.equal((await f.call('updateAccountSecurity', { ...auth, operation: 'enable' })).code, 'SECURITY_STATE_CHANGED');
  assert.equal((await f.call('updateAccountSecurity', { ...auth, operation: 'disable' })).code, 'SECURITY_INVALID_CODE');
  f.advance(MINUTE);
  const disabled = await f.operation('disable', auth, ['disable']);
  assert.equal(disabled.success, true);
  assert.equal(disabled.security.settings.twoStep, false);
});

test('解绑前支持核对当前邮箱，拒绝不匹配邮箱和直接无码解绑，解绑同时关闭两步验证', async () => {
  const f = setup();
  const { sessionToken } = await f.bound();
  f.advance(MINUTE);
  const mismatch = await f.call('verifyCurrentEmail', { sessionToken, email: QQ2 });
  assert.equal(mismatch.code, 'SECURITY_EMAIL_MISMATCH');
  const wrongSend = await f.call('sendSecurityCode', { sessionToken, purpose: 'unbind', currentEmail: QQ2 });
  assert.equal(wrongSend.code, 'SECURITY_EMAIL_MISMATCH');
  const matched = await f.call('verifyCurrentEmail', { sessionToken, email: QQ });
  assert.equal(matched.success, true);
  assert.equal(matched.security.matched, true);
  assert.equal((await f.call('updateAccountSecurity', { sessionToken, operation: 'unbind' })).code, 'SECURITY_INVALID_CODE');
  const enabled = await f.operation('enable', { sessionToken }, ['enable']);
  f.advance(MINUTE);
  const unbound = await f.operation('unbind', { sessionToken: enabled.security.session.token, currentEmail: QQ }, ['unbind']);
  assert.equal(unbound.security.settings.twoStep, false);
  assert.equal(unbound.security.settings.maskedEmail, '');
  assert.ok((await f.call('login')).user);
});

test('发送失败保留真实冷却，重发替换旧验证码，只有连续五次错误才记录异常', async () => {
  const f = setup();
  const { sessionToken } = await f.bound();
  f.advance(MINUTE);
  await f.operation('enable', { sessionToken }, ['enable']);
  const input = { loginTicket: (await f.call('login')).challenge.token };
  f.advance(MINUTE);
  f.controls.unavailable = true;
  const failed = await f.call('sendSecurityCode', { ...input, purpose: 'login' });
  assert.equal(failed.code, 'SECURITY_MAIL_FAILED');
  assert.equal(failed.detail.retryAt, 0);
  f.controls.unavailable = false;
  const old = await f.send('login', input);
  const latest = await f.send('login', input);
  const submit = login => f.call('completeSecurityLogin', { ...input, verification: { login } });
  assert.equal((await submit(old)).code, 'SECURITY_CODE_EXPIRED');
  const wrong = { ...latest, code: latest.code === '000000' ? '000001' : '000000' };
  for (let attempt = 1; attempt < 5; attempt++) assert.equal((await submit(wrong)).code, 'SECURITY_INVALID_CODE');
  assert.equal((await f.db.collection(OUTBOX).where({ type: 'risk' }).get()).data.length, 0);
  assert.equal((await submit(wrong)).code, 'SECURITY_CODE_LOCKED');
  assert.equal((await submit(latest)).code, 'SECURITY_CODE_LOCKED');
  assert.equal((await f.db.collection(OUTBOX).where({ type: 'risk' }).get()).data.length, 1);
  f.advance(MINUTE);
  const expired = await f.send('login', input);
  f.advance(5 * MINUTE);
  assert.equal((await submit(expired)).code, 'SECURITY_CODE_EXPIRED');
});

test('恢复要求验证新邮箱、管理员两步验证和审核验证码，恢复后继续执行两步验证', async () => {
  const f = setup();
  const alice = await f.bound();
  const admin = await f.bound(f.admin, '111111111@qq.com');
  f.users.get(admin.user._id).role = 'admin';
  f.advance(MINUTE);
  const [owner, operator] = await Promise.all([
    f.operation('enable', { sessionToken: alice.sessionToken }, ['enable']),
    f.operation('enable', { sessionToken: admin.sessionToken }, ['enable'], f.admin),
  ]);
  const input = { loginTicket: (await f.call('login')).challenge.token, email: QQ2 };
  const recovery = await f.send('recovery', input);
  const submitted = await f.call('submitSecurityRecovery', { ...input, verification: { recovery } });
  const adminAuth = { sessionToken: operator.security.session.token };
  const cases = await f.call('listSecurityRecoveries', adminAuth, f.admin);
  assert.equal(cases.security.items[0].caseId, submitted.security.caseId);
  assert.equal(cases.security.items[0].newEmail, undefined);
  f.advance(MINUTE);
  const choice = { ...adminAuth, targetId: alice.user._id, caseId: submitted.security.caseId,
    decision: 'approve', method: 'preexisting_support_record', evidenceRef: 'SUPPORT-123' };
  assert.equal((await f.call('reviewSecurityRecovery', choice, f.admin)).code, 'SECURITY_INVALID_CODE');
  const review = await f.send('review', choice, f.admin);
  assert.equal((await f.call('reviewSecurityRecovery', { ...choice, verification: { review } }, f.admin)).security.status, 'approved');
  assert.equal((await f.call('getProfile', { sessionToken: owner.security.session.token })).code, 'SECURITY_REAUTH_REQUIRED');
  assert.equal((await f.call('login')).challenge.maskedEmail, '9••••1@qq.com');
  assert.equal((await f.db.collection(AUDIT).where({ type: 'recovery_approved' }).get()).data[0].evidenceRef, 'SUPPORT-123');
});

test('邮件通知出箱去重，只重试已知失败，发送结果不明保留审计状态', async () => {
  const f = setup();
  const event = { to: QQ, type: 'bound', eventId: 'example', now: f.now() };
  await f.db.runTransaction(async tx => {
    await queueSecurityMail(tx, event);
    await queueSecurityMail(tx, event);
    await queueSecurityMail(tx, { ...event, type: 'unbound' });
  });
  const attempts = [];
  const mailer = { send: async ({ type, id }) => {
    attempts.push(id);
    if (type === 'unbound') throw Object.assign(new Error('timeout'), { delivery: 'uncertain', category: 'SMTP_UNCONFIRMED' });
    if (attempts.filter(item => item === id).length === 1) throw Object.assign(new Error('try again'), { delivery: 'retry', category: 'SMTP_TEMPORARY' });
  } };
  await Promise.all([deliverSecurityMail(f.db, mailer, f.now), deliverSecurityMail(f.db, mailer, f.now)]);
  assert.equal(attempts.length, 2);
  f.advance(MINUTE);
  await deliverSecurityMail(f.db, mailer, f.now);
  assert.equal(attempts.length, 3);
  const rows = (await f.db.collection(OUTBOX).where({}).get()).data;
  assert.deepEqual(rows.map(row => row.status), ['sent', 'uncertain']);
  assert.ok(rows.every(row => !row.to && !row.dueAt));
});

test('邮件使用 HTML 品牌字标、验证码区、有效期及动态字段转义', () => {
  const mail = renderMail('loginCode', { code: '001234', nickname: '<img onerror="x">' });
  assert.match(mail.html, /cid:cui-wordmark/);
  assert.match(mail.html, /001234/);
  assert.match(mail.html, /5 分钟/);
  assert.match(mail.html, /&lt;img onerror=&quot;x&quot;&gt;/);
  assert.doesNotMatch(mail.html, /<img onerror/);
  assert.match(mail.text, /自动发送/);
});

test('已关闭全部小程序侧验证码发送频率与每日上限限制，可连续立即发送', async () => {
  const f = setup();
  const { session: { token: sessionToken } } = await f.call('login');
  for (let index = 0; index < 16; index++) {
    await f.send('bind', { email: QQ, sessionToken });
  }
  await f.send('bind', { email: QQ2, sessionToken });
});

test('冷启动在云端确认会话前隐藏历史资料，微信身份切换不会自动恢复前一账号', async t => {
  const f = setup();
  const alice = await f.call('login');
  const key = require.resolve('../miniprogram/services/user');
  const stored = new Map([['campus.session.v1', alice.user._id],
    ['cui.security.session.v1', { ...alice.session, owner: alice.user._id }]]);
  const app = { globalData: { currentUser: alice.user } };
  let reply;
  global.getApp = () => app;
  global.wx = {
    getStorageSync: name => stored.get(name),
    setStorageSync: (name, value) => stored.set(name, value),
    removeStorageSync: name => stored.delete(name),
    cloud: { callFunction: ({ data }) => new Promise(resolve => { reply = async () => resolve({ result: await f.handle(data, f.bob) }); }) },
  };
  t.after(() => { delete global.wx; delete global.getApp; delete require.cache[key]; });
  const users = require(key);
  const resume = users.startSessionValidation();
  assert.equal(users.getCachedUser(), null);
  await reply();
  await assert.rejects(resume, { code: 'SECURITY_REAUTH_REQUIRED' });
  assert.equal(users.getCachedUser(), null);
  assert.equal(stored.has('cui.security.session.v1'), false);
  assert.equal(stored.has('campus.session.v1'), false);
});

test('邮箱登录：未注册或未绑定邮箱提示绑定邮箱后可使用且不建档；已绑定邮箱（含已开两步验证）单次邮箱验证即登录成功', async () => {
  const f = setup();

  // 未注册账号发起邮箱登录：拒绝且不自动建档
  const unregistered = await f.call('login', { method: 'email' });
  assert.equal(unregistered.success, false);
  assert.equal(unregistered.code, 'SECURITY_NO_EMAIL');
  assert.equal(unregistered.message, '绑定邮箱后可使用');
  assert.equal((await f.db.collection('users').where({}).get()).data.length, 0);

  // 已注册但未绑定邮箱：拒绝
  const first = await f.call('login');
  const unbound = await f.call('login', { method: 'email' });
  assert.equal(unbound.success, false);
  assert.equal(unbound.code, 'SECURITY_NO_EMAIL');
  assert.equal(unbound.message, '绑定邮箱后可使用');

  // 绑定邮箱（未开启两步验证）：邮箱登录一次验证即拿到完整会话
  let sessionToken = first.session.token;
  const bindOtp = await f.send('bind', { email: QQ, sessionToken });
  const bound = await f.call('updateAccountSecurity', { operation: 'bind', email: QQ, verification: { bind: bindOtp }, sessionToken });
  sessionToken = bound.security.session.token;

  const emailChallenge1 = await f.call('login', { method: 'email' });
  assert.equal(emailChallenge1.success, true);
  assert.equal(emailChallenge1.challenge.method, 'email');
  assert.equal(emailChallenge1.challenge.maskedEmail, '1••••9@qq.com');
  const loginOtp1 = await f.send('login', { loginTicket: emailChallenge1.challenge.token });
  const completed1 = await f.call('completeSecurityLogin', {
    loginTicket: emailChallenge1.challenge.token,
    verification: { login: loginOtp1 },
  });
  assert.equal(completed1.success, true);
  assert.ok(completed1.user._id);
  assert.ok(completed1.session.token);

  // 开启两步验证后再使用邮箱登录：同样只需单次验证即登录成功，不再要求二次验证
  const enabled = await f.call('updateAccountSecurity', { operation: 'enable', sessionToken: completed1.session.token });
  assert.equal(enabled.security.settings.twoStep, true);

  const emailChallenge2 = await f.call('login', { method: 'email' });
  assert.equal(emailChallenge2.success, true);
  assert.equal(emailChallenge2.challenge.method, 'email');
  const loginOtp2 = await f.send('login', { loginTicket: emailChallenge2.challenge.token });
  const completed2 = await f.call('completeSecurityLogin', {
    loginTicket: emailChallenge2.challenge.token,
    verification: { login: loginOtp2 },
  });
  assert.equal(completed2.success, true);
  assert.equal(completed2.challenge, undefined);
  assert.ok(completed2.session.token);

  // 拿到的完整会话可直接访问受保护接口
  const security = await f.call('getAccountSecurity', { sessionToken: completed2.session.token });
  assert.equal(security.success, true);
  assert.equal(security.security.twoStep, true);
  assert.equal(security.security.maskedEmail, '1••••9@qq.com');
});
