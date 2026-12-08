const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const OUTBOX = 'security_mail_outbox';
const SENDER = '萃 Cui 安全中心';
const SMTP_FAILURES = new Set(['SMTP_RUNTIME_UNSUPPORTED', 'NOT_CONFIGURED', 'SMTP_AUTH',
  'SMTP_TEMPORARY', 'SMTP_REJECTED', 'RECIPIENT_REJECTED', 'SMTP_UNAVAILABLE', 'SMTP_UNCONFIRMED', 'SMTP_DEPLOYMENT']);
const TEMPLATES = {
  bindCode: ['绑定 QQ 邮箱', '你正在为萃 Cui 账号绑定此邮箱。'],
  unbindCode: ['解绑 QQ 邮箱', '你正在解除萃 Cui 账号的邮箱绑定。'],
  loginCode: ['登录两步验证', '你的微信身份已确认。请完成邮箱验证以登录萃 Cui。'],
  sensitiveCode: ['确认敏感操作', '你正在确认一项萃 Cui 账号安全操作。'],
  enableCode: ['开启登录两步验证', '你正在为萃 Cui 账号开启登录两步验证。'],
  disableCode: ['关闭登录两步验证', '你正在为萃 Cui 账号关闭登录两步验证。'],
  recoveryCode: ['验证恢复邮箱', '你正在提交萃 Cui 账号恢复申请。此验证码仅确认你能访问新邮箱。'],
  reviewCode: ['确认账号恢复审核', '你正在处理一项账号恢复申请。请在管理工作台完成验证。'],
  bound: ['QQ 邮箱绑定成功', '萃 Cui 账号已绑定此邮箱。此邮箱可用于确认账号安全操作。'],
  unbound: ['QQ 邮箱已解绑', '萃 Cui 账号已解除此邮箱的绑定，并已关闭登录两步验证。'],
  twoStepOn: ['登录两步验证已开启', '此后重新登录萃 Cui 时，需要通过微信和邮箱两步验证。'],
  twoStepOff: ['登录两步验证已关闭', '邮箱敏感操作保护仍然有效。'],
  login: ['微信登录成功', '你的萃 Cui 账号刚刚通过微信完成了一次登录。'],
  risk: ['登录验证连续失败', '你的萃 Cui 账号在一轮已发送验证码的登录验证中连续输错五次。该验证码已失效。'],
  banned: ['账号封禁通知', '你的萃 Cui 账号已被管理员限制使用。请在小程序查看处理状态。'],
  unbanned: ['账号解封通知', '你的萃 Cui 账号已解除限制。请在微信小程序重新登录。'],
  appeal: ['申诉结果通知', '你的申诉已审核，请在小程序查看结果。'],
  recoveryApproved: ['账号恢复申请已通过', '管理员已审核账号恢复申请，并将账号绑定至申请中已验证的新邮箱。旧会话已失效。'],
  recoveryRejected: ['账号恢复申请未通过', '管理员未能核验本次申请的账号归属。账号的绑定邮箱及安全设置未更改。'],
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function renderMail(type, { code = '', nickname = '' } = {}) {
  const [title, description] = TEMPLATES[type];
  const verifiedCode = /^[0-9]{6}$/.test(code) ? code : '';
  const hint = verifiedCode
    ? '验证码自发送成功起 5 分钟内有效，仅限本次操作使用。请勿向他人透露验证码。如非本人操作，请忽略此邮件。'
    : '如非本人操作，请从微信进入萃 Cui，查看「账号与安全」或联系帮助中心。';
  const greeting = nickname ? `${Array.from(String(nickname)).slice(0, 20).join('')}，你好。` : '';
  const codeBlock = !verifiedCode ? '' : `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" bgcolor="#EDF2FF" style="padding:18px 8px;border-radius:14px;color:#234CBF;font:bold 32px/1.4 monospace;letter-spacing:5px">${verifiedCode}</td></tr></table>`;
  return {
    subject: `【萃 Cui】${title}`,
    text: [greeting, title, description, verifiedCode, hint, '此邮件由萃 Cui 安全中心自动发送，请勿直接回复。'].filter(Boolean).join('\n\n'),
    html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F2F2F6;color:#171B20;font-family:PingFang SC,Microsoft YaHei,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#F2F2F6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#FFFFFF" style="max-width:540px;border-radius:22px;border-top:4px solid #4775FA">
<tr><td style="padding:24px 22px 28px"><img src="cid:cui-wordmark" alt="萃 Cui" width="64" height="33" style="display:block;margin-bottom:12px;border:0">
<p style="margin:0 0 16px;color:#345BCB;font-size:14px">萃 Cui 安全中心</p>
<h1 style="margin:0 0 14px;font-size:24px;line-height:1.4">${title}</h1>
${greeting ? `<p style="margin:0 0 10px;font-size:15px">${escapeHtml(greeting)}</p>` : ''}
<p style="margin:0 0 18px;font-size:15px;line-height:1.7">${description}</p>
${codeBlock}<p style="margin:16px 0 0;color:#515969;font-size:13px;line-height:1.75">${hint}</p>
<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #E8EAF1;color:#515969;font-size:12px;line-height:1.6">此邮件由萃 Cui 安全中心自动发送，请勿直接回复。</p>
</td></tr></table></td></tr></table></body></html>`,
  };
}

function deliveryError(delivery, category) {
  return Object.assign(new Error('Security mail delivery failed'), { delivery, category });
}

function smtpOptions(env) {
  const provider = env.CUI_MAIL_PROVIDER || 'smtp';
  const address = env.CUI_SMTP_USER;
  const pass = env.CUI_SMTP_PASS;
  const host = env.CUI_SMTP_HOST || 'smtp.qq.com';
  const port = env.CUI_SMTP_PORT || '465';
  if (provider !== 'smtp' || !/^[a-z0-9_.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address || '') ||
      !pass || !/^[a-z0-9.-]+$/i.test(host) || !['465', '587'].includes(port)) return null;
  return { address, pass, host, port: Number(port) };
}

function mailFailureCategory(error) {
  return SMTP_FAILURES.has(error?.category) ? error.category : 'SMTP_UNCONFIRMED';
}

function createSecurityMailer(env = process.env, nodeVersion = process.versions.node) {
  let transport, logo;
  const supportedRuntime = Number(nodeVersion.split('.')[0]) >= 20;
  function readiness() {
    if (!supportedRuntime) return 'SMTP_RUNTIME_UNSUPPORTED';
    return smtpOptions(env) ? '' : 'NOT_CONFIGURED';
  }
  return {
    readiness,
    ready: () => !readiness(),
    async send({ to, type, id, code, nickname }) {
      const issue = readiness();
      if (issue) throw deliveryError('retry', issue);
      const config = smtpOptions(env);
      try {
        transport ||= require('nodemailer').createTransport({
          host: config.host, port: config.port, secure: config.port === 465, requireTLS: true,
          auth: { user: config.address, pass: config.pass }, tls: { minVersion: 'TLSv1.2' },
          disableFileAccess: true, disableUrlAccess: true, dnsTimeout: 4000,
          connectionTimeout: 5000, greetingTimeout: 4500, socketTimeout: 8000,
        });
        logo ||= fs.readFileSync(path.join(__dirname, 'security-mail-logo.png'));
        const info = await transport.sendMail({
          ...renderMail(type, { code, nickname }), from: { name: SENDER, address: config.address },
          to, messageId: `<cui-${id}@${config.address.split('@')[1]}>`,
          attachments: [{ filename: 'cui.png', content: logo, contentType: 'image/png', cid: 'cui-wordmark' }],
          signal: AbortSignal.timeout(12000),
        });
        if (!info.accepted?.length || info.rejected?.length) throw deliveryError('permanent', 'RECIPIENT_REJECTED');
      } catch (error) {
        if (error.delivery) throw error;
        if (error.code === 'EAUTH') throw deliveryError('retry', 'SMTP_AUTH');
        if (['ENOENT', 'MODULE_NOT_FOUND', 'ERR_REQUIRE_ESM'].includes(error.code)) throw deliveryError('retry', 'SMTP_DEPLOYMENT');
        if (error.responseCode >= 400 && error.responseCode < 500) throw deliveryError('retry', 'SMTP_TEMPORARY');
        if (error.responseCode >= 500) throw deliveryError('permanent', 'SMTP_REJECTED');
        if (['CONN', 'EHLO', 'HELO', 'STARTTLS', 'AUTH', 'MAIL FROM', 'RCPT TO'].includes(error.command) ||
            ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'].includes(error.timeoutType) ||
            error.code === 'EDNS') throw deliveryError('retry', 'SMTP_UNAVAILABLE');
        throw deliveryError('uncertain', 'SMTP_UNCONFIRMED');
      }
    },
  };
}

// Called only in the transaction that commits the business event.
async function queueSecurityMail(tx, { to, type, eventId, now }) {
  if (!to) return;
  const id = crypto.createHash('sha256').update(JSON.stringify([type, eventId, to])).digest('hex').slice(0, 32);
  const ref = tx.collection(OUTBOX).doc(id);
  if ((await ref.get()).data) return;
  await ref.set({ data: { to, type, status: 'queued', attempts: 0, dueAt: now, createdAt: now } });
}

function finishRecord(row, status, now, category) {
  return { type: row.type, attempts: row.attempts, createdAt: row.createdAt, status, finishedAt: now,
    ...(category ? { category } : {}) };
}

async function deliverSecurityMail(db, mailer, clock = Date.now) {
  if (mailer.readiness?.()) return { processed: 0 };
  const rows = (await db.collection(OUTBOX).where({ dueAt: db.command.lte(clock()) })
    .orderBy('dueAt', 'asc').limit(8).get()).data;
  await Promise.allSettled(rows.map(async ({ _id: id }) => {
    const claimed = await db.runTransaction(async tx => {
      const ref = tx.collection(OUTBOX).doc(id);
      const row = (await ref.get()).data;
      const now = clock();
      if (!row || !Number.isFinite(row.dueAt) || row.dueAt > now) return null;
      if (row.status === 'sending') {
        await ref.set({ data: finishRecord(row, 'uncertain', now, 'LEASE_EXPIRED') });
        return null;
      }
      if (row.status !== 'queued') return null;
      const lease = crypto.randomBytes(16).toString('hex');
      await ref.update({ data: { status: 'sending', attempts: row.attempts + 1, lease, dueAt: now + 90000 } });
      return { ...row, attempts: row.attempts + 1, lease };
    });
    const row = txValue(claimed);
    if (!row) return;
    let failure;
    try { await mailer.send({ to: row.to, type: row.type, id }); }
    catch (error) { failure = error; }
    await db.runTransaction(async tx => {
      const ref = tx.collection(OUTBOX).doc(id);
      const latest = (await ref.get()).data;
      if (latest?.lease !== row.lease) return;
      const now = clock();
      if (failure?.delivery === 'retry' && row.attempts < 5) {
        await ref.update({ data: { status: 'queued', lease: '', category: failure.category, dueAt: now + 60000 * 2 ** (row.attempts - 1) } });
        return;
      }
      const status = !failure ? 'sent' : failure.delivery === 'uncertain' || !failure.delivery ? 'uncertain' : 'failed';
      await ref.set({ data: finishRecord(row, status, now, failure?.category || (failure ? 'UNKNOWN' : '')) });
    });
  })).then(results => {
    if (results.some(result => result.status === 'rejected')) console.error('Security mail: outbox transaction failed');
  });
  return { processed: rows.length };
}

function txValue(value) {
  return value && Object.prototype.hasOwnProperty.call(value, 'result') ? value.result : value;
}

module.exports = { createSecurityMailer, queueSecurityMail, deliverSecurityMail, renderMail, mailFailureCategory, txValue };
