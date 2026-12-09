const crypto = require('crypto');
const { queueSecurityMail, mailFailureCategory, txValue } = require('./security-mail');

const SECURITY = 'account_security';
const RECOVERIES = 'account_security_recoveries';
const AUDIT = 'account_security_audit';
const DAY = 86400000;
const SESSION_AGE = 30 * DAY;
const ONBOARDING_AGE = 15 * 60000;
const CODE_AGE = 300000;
const RETRY_INTERVAL = 60000;
const MAX_ATTEMPTS = 5;
const USER_ID = /^u_[a-f0-9]{32}$/;
const NONCE = /^[a-f0-9]{32}$/;
const SECRET = /^[a-fA-F0-9]{64}$/;
const ACTIONS = ['getAccountSecurity', 'sendSecurityCode', 'verifyCurrentEmail', 'completeSecurityLogin',
  'updateAccountSecurity', 'revokeSecuritySession', 'completeOnboardingLogin', 'confirmOnboardingLogin',
  'getSecurityRecovery', 'submitSecurityRecovery', 'listSecurityRecoveries', 'reviewSecurityRecovery'];
const CODES = ['SECURITY_REAUTH_REQUIRED', 'SECURITY_NOT_READY', 'SECURITY_NO_EMAIL', 'SECURITY_INVALID_EMAIL',
  'SECURITY_EMAIL_MISMATCH', 'SECURITY_EMAIL_UNAVAILABLE', 'SECURITY_STATE_CHANGED', 'SECURITY_BAD_REQUEST', 'SECURITY_MAIL_FAILED',
  'SECURITY_SEND_LIMIT', 'SECURITY_SEND_COOLDOWN', 'SECURITY_INVALID_CODE', 'SECURITY_CODE_EXPIRED',
  'SECURITY_CODE_LOCKED', 'SECURITY_RECOVERY_PENDING', 'SECURITY_RECOVERY_STALE'];
const OTP = {
  bind: 'bindCode', unbind: 'unbindCode',
  enable: 'enableCode', disable: 'disableCode', login: 'loginCode', recovery: 'recoveryCode', review: 'reviewCode',
};
const GUEST_SQUARE = new Set(['listSquarePosts', 'getSquarePost', 'listSquareReplies', 'listSquareReplyChildren',
  'getSquarePublicProfile', 'getSquarePublicAccountInfo', 'listNewsPosts', 'searchSquareContent']);
const ONBOARDING_ACTIONS = new Set(['getProfile', 'getSquarePublicProfile', 'listSquarePosts',
  'getSquareFollowStates', 'setSquareFollow', 'updateProfile']);

function fail(code, message, detail) {
  throw Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
}
function nonce() { return crypto.randomBytes(16).toString('hex'); }
function revision(user) { return user?.securityVersion || 0; }
function stateChanged() { fail('SECURITY_STATE_CHANGED', '安全设置已变更，请返回后重新操作'); }
function reauth() { fail('SECURITY_REAUTH_REQUIRED', '登录状态已失效，请重新使用微信登录'); }
function requireActive(user) {
  if (!user) fail('NOT_REGISTERED', '请先登录');
  if (user.status !== 'active') fail('ACCOUNT_DISABLED', '当前账号暂不可使用');
  if (!['user', 'student', 'admin'].includes(user.role)) fail('INVALID_ROLE', '账号身份异常，请联系管理员');
}
function requireEmail(email) {
  const value = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@qq\.com$/.test(value) || value.includes('..')) {
    fail('SECURITY_INVALID_EMAIL', '请输入有效的 @qq.com 邮箱');
  }
  return value;
}
function maskEmail(email) {
  if (!email) return '';
  const [name] = email.split('@');
  return name.length <= 2 ? `${name[0]}••••@qq.com` : `${name[0]}••••${name.slice(-1)}@qq.com`;
}
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function equal(left, right) {
  return typeof left === 'string' && typeof right === 'string' && left.length === right.length &&
    crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right));
}
function read(scope, table, id) { return scope.collection(table).doc(id).get().then(result => result.data || null); }
function put(scope, table, id, data) { return scope.collection(table).doc(id).set({ data }); }
function update(scope, table, id, data) { return scope.collection(table).doc(id).update({ data }); }
function bindingId(user) { return `bind_${user._id}`; }
function claimId(email) { return `mail_${digest(email).slice(0, 48)}`; }
function slot(user, purpose) { return `otp_${user._id}_${purpose}`; }
function canReadAsGuest(action, event) {
  return GUEST_SQUARE.has(action) && event.mine !== true && event.personalize !== true;
}

function createAccountSecurity(db, { mailer, secret, now = Date.now } = {}) {
  const key = typeof secret === 'string' && SECRET.test(secret) ? Buffer.from(secret, 'hex') : null;
  const hmac = (label, input) => crypto.createHmac('sha256', key).update(label).update('\0').update(input).digest('hex');
  const ready = () => Boolean(key && mailer?.ready());
  const transact = async callback => txValue(await db.runTransaction(callback));

  function mint(user, kind, duration, id = nonce(), expiresAt = now() + duration) {
    const ticket = { kind, uid: user._id, rev: revision(user), id, exp: expiresAt };
    const value = Buffer.from(JSON.stringify(ticket)).toString('base64url');
    return { token: `${value}.${hmac('ticket', value)}`, expiresAt: ticket.exp };
  }
  function parse(user, token, kind) {
    if (!key || typeof token !== 'string' || !/^[a-zA-Z0-9_-]{30,400}\.[a-f0-9]{64}$/.test(token)) return null;
    const [value, mac] = token.split('.');
    if (!equal(hmac('ticket', value), mac)) return null;
    try {
      const ticket = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
      if (ticket.kind === kind && ticket.uid === user._id && ticket.rev === revision(user) &&
          NONCE.test(ticket.id) && Number.isSafeInteger(ticket.exp) && ticket.exp > now()) return ticket;
    } catch (_) { return null; }
    return null;
  }
  async function session(user, event, scope = db, kind = 'session') {
    if (kind === 'session' && user.onboardingPending === true) return null;
    const ticket = parse(user, event.sessionToken, kind) ||
      (kind === 'session' ? parse(user, event.sessionToken, 'onboarding_session') : null);
    if (!ticket || await read(scope, SECURITY, `revoked_${ticket.id}`)) return null;
    return ticket;
  }
  async function requireSession(user, event, scope = db) {
    requireActive(user);
    const ticket = await session(user, event, scope);
    if (!ticket) reauth();
    return ticket;
  }
  async function guard(user, event) {
    if (!user && event.sessionToken) reauth();
    if (!user || (!user.loginTwoStep && user.onboardingPending !== true && !event.sessionToken)) return user;
    requireActive(user);
    if (await session(user, event)) return user;
    if (ONBOARDING_ACTIONS.has(event.action) && event.mine !== true && event.profileAccountId === undefined &&
        await session(user, event, db, 'onboarding')) return user;
    if (!event.sessionToken && canReadAsGuest(event.action, event)) return null;
    reauth();
  }
  function needsOnboarding(user, event) {
    // Older clients explicitly request a provisional session for every login.
    return user.onboardingPending === true || (event.deferSession === true && event.onboarding !== 'first-login');
  }
  async function beginLogin(user, event = {}) {
    requireActive(user);
    if (!user.loginTwoStep) {
      const onboardingRequired = needsOnboarding(user, event);
      return { session: issueLogin(user, onboardingRequired), onboardingRequired };
    }
    const settings = await read(db, SECURITY, bindingId(user));
    if (!key || !settings?.email) fail('SECURITY_NOT_READY', '两步验证暂不可用，请联系帮助中心');
    const { token, expiresAt } = mint(user, 'login', 15 * 60000);
    return { challenge: { token, expiresAt, maskedEmail: maskEmail(settings.email) } };
  }
  function issueLogin(user, onboardingRequired) {
    if (user.onboardingPending === true && !key) fail('SECURITY_NOT_READY', '登录服务暂不可用，请稍后重试');
    if (!key) return null;
    return onboardingRequired ? mint(user, 'onboarding', ONBOARDING_AGE) : mint(user, 'session', SESSION_AGE);
  }
  async function beginEmailLogin(user) {
    requireActive(user);
    const settings = await read(db, SECURITY, bindingId(user));
    if (!settings?.email) fail('SECURITY_NO_EMAIL', '绑定邮箱后可使用');
    if (!ready()) {
      if (mailer?.readiness?.() === 'SMTP_RUNTIME_UNSUPPORTED') {
        console.error('Security mail: SMTP_RUNTIME_UNSUPPORTED');
        fail('SECURITY_NOT_READY', '邮件服务暂不可用，请联系帮助中心');
      }
      fail('SECURITY_NOT_READY', '邮件服务尚未配置，请联系帮助中心');
    }
    const { token, expiresAt } = mint(user, 'email_login', 15 * 60000);
    return { challenge: { token, expiresAt, maskedEmail: maskEmail(settings.email), method: 'email' } };
  }
  function restoreSession(user, event) {
    if (event.sessionToken || event.securityClient !== true || !key) return null;
    if (event.restoreOwner !== user._id) reauth();
    if (user.loginTwoStep) reauth();
    return mint(user, 'session', SESSION_AGE);
  }
  function view(user, settings) {
    return { maskedEmail: maskEmail(settings?.email), twoStep: Boolean(user.loginTwoStep),
      loginNotices: settings?.loginNotices === true, mailReady: ready() };
  }
  async function audit(tx, user, type, extra = {}) {
    await put(tx, AUDIT, nonce(), { userId: user._id, type, at: now(), ...extra });
  }
  async function notify(tx, to, type, eventId) {
    if (to) await queueSecurityMail(tx, { to, type, eventId, now: now() });
  }
  async function loginNotice(tx, user, settings, time = now()) {
    if (!settings?.loginNotices) return;
    const bucket = Math.floor(time / (30 * 60000));
    await notify(tx, settings.email, 'login', `${user._id}_${bucket}`);
  }
  async function notifyCompletedLogin(user, issued) {
    if (!issued || !revision(user)) return;
    // Optional delivery cannot prevent an already authenticated account from logging in.
    try {
      await transact(async tx => {
        const current = await read(tx, 'users', user._id);
        if (current?.status !== 'active' || revision(current) !== revision(user)) return;
        const settings = await read(tx, SECURITY, bindingId(current));
        const time = issued.kind === 'onboarding_session' ? issued.exp - SESSION_AGE : undefined;
        await loginNotice(tx, current, settings, time);
      });
    } catch (_) { console.error('Security mail: login notice could not be queued'); }
  }
  function targetEmail(current, settings) {
    if (current === settings?.email) fail('SECURITY_INVALID_EMAIL', '请输入与原绑定邮箱不同的邮箱');
    return current;
  }
  async function requireAvailable(scope, email, user) {
    const claim = await read(scope, SECURITY, claimId(email));
    if (claim && claim.userId !== user._id) fail('SECURITY_EMAIL_UNAVAILABLE', '该邮箱无法绑定，请使用其他 QQ 邮箱');
  }
  async function recoveryTicket(tx, user, event) {
    if (event.loginTicket) {
      const twoStepTicket = user.loginTwoStep ? parse(user, event.loginTicket, 'login') : null;
      const emailLoginTicket = parse(user, event.loginTicket, 'email_login');
      const ticket = twoStepTicket || emailLoginTicket;
      if (!ticket) reauth();
      return ticket;
    }
    return requireSession(user, event, tx);
  }
  async function reviewCase(tx, user, event) {
    if (user.role !== 'admin' || !user.loginTwoStep || !USER_ID.test(event.targetId || '') || event.targetId === user._id) {
      fail('FORBIDDEN', '账号恢复审核需要管理员开启两步验证，且不能处理自己的申请');
    }
    const item = await read(tx, RECOVERIES, event.targetId);
    if (!item || item.caseId !== event.caseId || item.status !== 'pending' || item.expiresAt <= now()) {
      fail('SECURITY_RECOVERY_STALE', '申请已处理或已过期，请刷新申请列表');
    }
    if (!['approve', 'reject'].includes(event.decision)) fail('SECURITY_BAD_REQUEST', '请选择审核结果');
    return item;
  }
  async function descriptor(tx, current, event, purpose) {
    requireActive(current);
    const settings = await read(tx, SECURITY, bindingId(current));
    const oldEmail = settings?.email || '';
    let ticket, email = oldEmail, target = '';
    if (purpose === 'login') {
      const twoStepTicket = current.loginTwoStep ? parse(current, event.loginTicket, 'login') : null;
      const emailLoginTicket = parse(current, event.loginTicket, 'email_login');
      ticket = twoStepTicket || emailLoginTicket;
      if (!ticket) reauth();
    } else if (purpose === 'recovery') {
      ticket = await recoveryTicket(tx, current, event);
    } else {
      ticket = await requireSession(current, event, tx);
    }
    if (purpose === 'bind' && oldEmail) stateChanged();
    if (!oldEmail && purpose !== 'bind') fail('SECURITY_NO_EMAIL', '请先绑定 QQ 邮箱');
    if (['bind', 'recovery'].includes(purpose)) {
      target = targetEmail(requireEmail(event.email), settings);
      await requireAvailable(tx, target, current);
      email = target;
    }
    if (purpose === 'unbind' && event.currentEmail !== undefined) {
      if (!equal(requireEmail(event.currentEmail), oldEmail)) {
        fail('SECURITY_EMAIL_MISMATCH', '输入的邮箱与当前绑定邮箱不一致');
      }
    }
    if ((purpose === 'enable' && current.loginTwoStep) || (purpose === 'disable' && !current.loginTwoStep)) stateChanged();
    if (purpose === 'review') {
      const item = await reviewCase(tx, current, event);
      target = `${item._id}:${item.caseId}:${event.decision}`;
    }
    return { email, target, binding: ticket.id, version: revision(current), settings };
  }
  function otpDigest(code, id, user, purpose, spec) {
    return hmac('otp', JSON.stringify([code, id, user._id, purpose, spec.email, spec.target, spec.binding, spec.version]));
  }
  async function sendCode(user, event) {
    const purpose = event.purpose;
    if (!Object.hasOwn(OTP, purpose)) fail('SECURITY_BAD_REQUEST', '验证码用途无效');
    if (!ready()) {
      if (mailer?.readiness?.() === 'SMTP_RUNTIME_UNSUPPORTED') {
        console.error('Security mail: SMTP_RUNTIME_UNSUPPORTED');
        fail('SECURITY_NOT_READY', '邮件服务暂不可用，请联系帮助中心');
      }
      fail('SECURITY_NOT_READY', '邮件服务尚未配置，请联系帮助中心');
    }
    const id = nonce(), code = String(crypto.randomInt(1000000)).padStart(6, '0');
    const reserved = await transact(async tx => {
      const current = await read(tx, 'users', user._id);
      const spec = await descriptor(tx, current, event, purpose);
      if (purpose === 'recovery') {
        const pending = await read(tx, RECOVERIES, user._id);
        if (pending?.status === 'pending' && pending.version === revision(current) && pending.expiresAt > now()) {
          fail('SECURITY_RECOVERY_PENDING', '已提交恢复申请，请等待审核');
        }
      }
      const time = now();
      await put(tx, SECURITY, slot(current, purpose), { id, binding: spec.binding, version: spec.version,
        contextHash: digest(JSON.stringify([spec.email, spec.target])), hash: otpDigest(code, id, current, purpose, spec),
        sent: false, failures: 0, expiresAt: time + CODE_AGE });
      return { email: spec.email, retryAt: 0 };
    });
    try { await mailer.send({ to: reserved.email, type: OTP[purpose], id, code }); }
    catch (error) {
      const category = mailFailureCategory(error);
      console.error('Security mail: verification delivery failed', category);
      const message = ['SMTP_AUTH', 'SMTP_DEPLOYMENT', 'SMTP_RUNTIME_UNSUPPORTED', 'NOT_CONFIGURED'].includes(category)
        ? '邮件服务暂不可用，请联系帮助中心'
        : category === 'RECIPIENT_REJECTED'
          ? '邮箱未能接收验证码，请核对邮箱地址'
          : '邮件发送未确认，请重新获取';
      fail('SECURITY_MAIL_FAILED', message, { retryAt: 0 });
    }
    const expiresAt = await transact(async tx => {
      const row = await read(tx, SECURITY, slot(user, purpose));
      if (row?.id !== id || row.expiresAt <= now()) stateChanged();
      const expires = now() + CODE_AGE;
      await update(tx, SECURITY, slot(user, purpose), { sent: true, expiresAt: expires });
      return expires;
    });
    return { id, maskedEmail: maskEmail(reserved.email), retryAt: 0, expiresAt };
  }
  async function verifyCurrentEmail(user, event) {
    const entered = requireEmail(event.email);
    return transact(async tx => {
      const current = await read(tx, 'users', user._id);
      await requireSession(current, event, tx);
      const settings = await read(tx, SECURITY, bindingId(current));
      const oldEmail = settings?.email || '';
      if (!oldEmail) fail('SECURITY_NO_EMAIL', '请先绑定 QQ 邮箱');
      if (!equal(entered, oldEmail)) {
        return { failure: { code: 'SECURITY_EMAIL_MISMATCH', message: '输入的邮箱与当前绑定邮箱不一致' } };
      }
      return { matched: true, maskedEmail: maskEmail(oldEmail) };
    });
  }
  async function verify(tx, user, event, purpose, spec) {
    const input = event.verification?.[purpose];
    if (!NONCE.test(input?.id || '') || !/^[0-9]{6}$/.test(input?.code || '') || typeof input?.code !== 'string') {
      return { code: 'SECURITY_INVALID_CODE', message: '请输入已发送的六位验证码' };
    }
    const recordId = slot(user, purpose);
    const row = await read(tx, SECURITY, recordId);
    if (!row?.sent || row.id !== input.id || row.binding !== spec.binding || row.version !== spec.version ||
        row.contextHash !== digest(JSON.stringify([spec.email, spec.target])) || row.expiresAt <= now()) {
      return { code: 'SECURITY_CODE_EXPIRED', message: '验证码已失效，请重新获取' };
    }
    if (row.failures >= MAX_ATTEMPTS) return { code: 'SECURITY_CODE_LOCKED', message: '验证码错误次数已达上限，请重新获取' };
    if (equal(row.hash, otpDigest(input.code, row.id, user, purpose, spec))) return { ref: recordId };
    const failures = row.failures + 1;
    await update(tx, SECURITY, recordId, { failures });
    if (failures === MAX_ATTEMPTS && purpose === 'login') {
      await audit(tx, user, 'login_code_locked');
      await notify(tx, spec.email, 'risk', row.id);
    }
    return failures === MAX_ATTEMPTS
      ? { code: 'SECURITY_CODE_LOCKED', message: '验证码错误次数已达上限，请重新获取' }
      : { code: 'SECURITY_INVALID_CODE', message: '验证码错误，请核对后重试' };
  }
  async function consume(tx, user, event, purposes) {
    const proofs = [];
    for (const purpose of purposes) {
      const spec = await descriptor(tx, user, event, purpose);
      proofs.push(await verify(tx, user, event, purpose, spec));
    }
    const failure = proofs.find(proof => proof.code);
    if (failure) return { failure };
    for (const proof of proofs) await tx.collection(SECURITY).doc(proof.ref).remove();
    return {};
  }
  async function completeLogin(user, event) {
    const completed = await transact(async tx => {
      const current = await read(tx, 'users', user._id);
      const proof = await consume(tx, current, event, ['login']);
      if (proof.failure) return proof;
      const onboardingRequired = needsOnboarding(current, event);
      return { user: current, session: issueLogin(current, onboardingRequired), onboardingRequired };
    });
    if (completed.user && !completed.onboardingRequired) await notifyCompletedLogin(completed.user, completed.session);
    return completed;
  }
  async function completeOnboardingLogin(user, event) {
    const pending = await session(user, event, db, 'onboarding');
    if (!pending) reauth();
    // A retry returns the same session. Revoking the temporary ticket cancels both proofs.
    const issued = mint(user, 'onboarding_session', SESSION_AGE, pending.id, pending.exp - ONBOARDING_AGE + SESSION_AGE);
    return { session: issued };
  }
  async function confirmOnboardingLogin(user, event) {
    const { current, ticket } = await transact(async tx => {
      const current = await read(tx, 'users', user._id);
      requireActive(current);
      const ticket = await session(current, event, tx, 'onboarding_session');
      if (!ticket) reauth();
      if (current.onboardingPending === true) {
        if (ticket.exp - SESSION_AGE + ONBOARDING_AGE <= now()) reauth();
        await update(tx, 'users', current._id, { onboardingPending: false });
      }
      return { current, ticket };
    });
    await notifyCompletedLogin(current, ticket);
    return { confirmed: true };
  }
  async function updateSecurity(user, event) {
    return transact(async tx => {
      const current = await read(tx, 'users', user._id);
      await requireSession(current, event, tx);
      const settings = await read(tx, SECURITY, bindingId(current));
      const oldEmail = settings?.email || '';
      const operation = event.operation;
      if (operation === 'loginNotices') {
        if (!oldEmail) fail('SECURITY_NO_EMAIL', '请先绑定 QQ 邮箱');
        if (typeof event.enabled !== 'boolean') fail('SECURITY_BAD_REQUEST', '通知设置无效');
        const changed = { email: oldEmail, loginNotices: event.enabled };
        await put(tx, SECURITY, bindingId(current), changed);
        return { settings: view(current, changed) };
      }
      if (!['bind', 'unbind', 'enable', 'disable'].includes(operation)) fail('SECURITY_BAD_REQUEST', '安全操作无效');
      if (operation === 'enable') {
        if (!oldEmail) fail('SECURITY_NO_EMAIL', '请先绑定 QQ 邮箱');
        if (current.loginTwoStep) stateChanged();
      } else {
        const proof = await consume(tx, current, event, [operation]);
        if (proof.failure) return proof;
      }
      const email = operation === 'unbind' ? '' : operation === 'bind' ? requireEmail(event.email) : oldEmail;
      const twoStep = operation === 'enable' || (operation !== 'disable' && operation !== 'unbind' && Boolean(current.loginTwoStep));
      const next = await saveBinding(tx, current, settings, email, twoStep);
      await audit(tx, current, operation);
      const type = { bind: 'bound', unbind: 'unbound', enable: 'twoStepOn', disable: 'twoStepOff' }[operation];
      const eventId = `${user._id}_${revision(next.user)}`;
      await notify(tx, email || oldEmail, type, eventId);
      return { settings: view(next.user, next.settings), session: mint(next.user, 'session', SESSION_AGE) };
    });
  }
  async function saveBinding(tx, user, settings, email, twoStep) {
    const oldEmail = settings?.email || '';
    if (email !== oldEmail) {
      if (email) {
        await requireAvailable(tx, email, user);
        await put(tx, SECURITY, claimId(email), { userId: user._id });
      }
      if (oldEmail) {
        const claim = await read(tx, SECURITY, claimId(oldEmail));
        if (claim?.userId !== user._id) stateChanged();
        await tx.collection(SECURITY).doc(claimId(oldEmail)).remove();
      }
    }
    const changed = { email, loginNotices: Boolean(email && settings?.loginNotices) };
    const updates = { securityVersion: revision(user) + 1, loginTwoStep: twoStep };
    await put(tx, SECURITY, bindingId(user), changed);
    await update(tx, 'users', user._id, updates);
    return { user: { ...user, ...updates }, settings: changed };
  }
  function recoveryView(item, user) {
    const expired = item.status === 'pending' && (item.expiresAt <= now() || item.version !== revision(user));
    return { caseId: item.caseId, status: expired ? 'expired' : item.status,
      submittedAt: item.submittedAt, expiresAt: item.expiresAt };
  }
  async function submitRecovery(user, event) {
    return transact(async tx => {
      const current = await read(tx, 'users', user._id);
      const existing = await read(tx, RECOVERIES, user._id);
      if (existing?.status === 'pending' && existing.version === revision(current) && existing.expiresAt > now()) {
        fail('SECURITY_RECOVERY_PENDING', '已提交恢复申请，请等待审核');
      }
      const proof = await consume(tx, current, event, ['recovery']);
      if (proof.failure) return proof;
      const item = { caseId: nonce(), status: 'pending', submittedAt: now(), expiresAt: now() + 7 * DAY,
        version: revision(current), newEmail: requireEmail(event.email) };
      await put(tx, RECOVERIES, user._id, item);
      await audit(tx, current, 'recovery_submitted', { caseId: item.caseId });
      return recoveryView(item, current);
    });
  }
  async function listRecoveries(user, event) {
    if (user.role !== 'admin' || !user.loginTwoStep) fail('FORBIDDEN', '账号恢复审核需要管理员开启两步验证');
    const offset = event.offset === undefined ? 0 : event.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000) fail('SECURITY_BAD_REQUEST', '申请列表位置无效');
    const rows = (await db.collection(RECOVERIES).where({ status: 'pending', expiresAt: db.command.gt(now()) })
      .orderBy('expiresAt', 'asc').skip(offset).limit(21).get()).data;
    const items = await Promise.all(rows.slice(0, 20).map(async item => {
      const target = await read(db, 'users', item._id);
      if (!target || target.status !== 'active' || item.version !== revision(target)) return null;
      return { ...recoveryView(item, target), targetId: item._id, accountId: target.accountId || '',
        maskedNewEmail: maskEmail(item.newEmail), schoolVerified: target?.certificationStatus === 'approved' };
    }));
    return { items: items.filter(Boolean), nextOffset: rows.length > 20 ? offset + 20 : null };
  }
  async function reviewRecovery(user, event) {
    return transact(async tx => {
      const operator = await read(tx, 'users', user._id);
      await requireSession(operator, event, tx);
      const item = await reviewCase(tx, operator, event);
      const approved = event.decision === 'approve';
      const evidenceRef = typeof event.evidenceRef === 'string' ? event.evidenceRef.trim() : '';
      const method = event.method;
      if (approved && (!['verified_school_and_contact', 'preexisting_support_record'].includes(method) ||
          !/^[A-Z0-9][A-Z0-9_-]{5,39}$/i.test(evidenceRef))) {
        fail('SECURITY_BAD_REQUEST', '请选择线下身份核验方式并填写内部工单编号');
      }
      const target = await read(tx, 'users', item._id);
      requireActive(target);
      if (revision(target) !== item.version) stateChanged();
      if (approved && method === 'verified_school_and_contact') {
        const cert = await read(tx, 'certification_applications', `cert_${target._id}`);
        if (target.certificationStatus !== 'approved' || cert?.status !== 'approved' || cert.userId !== target._id) {
          fail('SECURITY_BAD_REQUEST', '该账号没有可核对的已通过学校认证');
        }
      }
      const settings = await read(tx, SECURITY, bindingId(target));
      if (!settings?.email) stateChanged();
      const proof = await consume(tx, operator, event, ['review']);
      if (proof.failure) return proof;
      if (approved) await saveBinding(tx, target, settings, item.newEmail, Boolean(target.loginTwoStep));
      const status = approved ? 'approved' : 'rejected';
      await put(tx, RECOVERIES, item._id, { caseId: item.caseId, status, submittedAt: item.submittedAt, expiresAt: item.expiresAt, reviewedAt: now() });
      await audit(tx, target, `recovery_${status}`, { caseId: item.caseId, reviewerId: operator._id,
        ...(approved ? { method, evidenceRef } : {}) });
      const mail = approved ? 'recoveryApproved' : 'recoveryRejected';
      await notify(tx, item.newEmail, mail, item.caseId);
      if (approved) await notify(tx, settings.email, mail, item.caseId);
      return { status };
    });
  }
  async function action(name, user, event) {
    requireActive(user);
    if (name === 'sendSecurityCode') return sendCode(user, event);
    if (name === 'verifyCurrentEmail') return verifyCurrentEmail(user, event);
    if (name === 'completeSecurityLogin') return completeLogin(user, event);
    if (name === 'completeOnboardingLogin') return completeOnboardingLogin(user, event);
    if (name === 'confirmOnboardingLogin') return confirmOnboardingLogin(user, event);
    if (name === 'getSecurityRecovery' || name === 'submitSecurityRecovery') {
      await recoveryTicket(db, user, event);
      if (name === 'submitSecurityRecovery') return submitRecovery(user, event);
      const item = await read(db, RECOVERIES, user._id);
      return item ? recoveryView(item, user) : null;
    }
    if (name === 'getAccountSecurity' && !key && !revision(user) && !user.loginTwoStep && user.onboardingPending !== true) return view(user, null);
    if (name === 'revokeSecuritySession') {
      const pending = await session(user, event, db, 'onboarding');
      const ticket = pending || await requireSession(user, event);
      await put(db, SECURITY, `revoked_${ticket.id}`, { expiresAt: pending ? ticket.exp - ONBOARDING_AGE + SESSION_AGE : ticket.exp });
      return { revoked: true };
    }
    await requireSession(user, event);
    if (name === 'getAccountSecurity') return view(user, revision(user) ? await read(db, SECURITY, bindingId(user)) : null);
    if (name === 'updateAccountSecurity') return updateSecurity(user, event);
    if (name === 'listSecurityRecoveries') return listRecoveries(user, event);
    if (name === 'reviewSecurityRecovery') return reviewRecovery(user, event);
    fail('SECURITY_BAD_REQUEST', '安全操作无效');
  }
  return { guard, beginLogin, beginEmailLogin, restoreSession, notifyCompletedLogin, action };
}

module.exports = { createAccountSecurity, ACTIONS, CODES, SECURITY, RECOVERIES, AUDIT, maskEmail };
