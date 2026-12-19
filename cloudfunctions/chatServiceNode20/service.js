const crypto = require('crypto');
const { directMessages, hash, read } = require('./direct-messages');
const errors = {
  UNAUTHENTICATED: '请先登录', SECURITY_REAUTH_REQUIRED: '登录已失效，请重新登录',
  DM_SELF_FORBIDDEN: '不能给自己发私信', DM_BLOCKED_BY_SELF: '你已拉黑对方，解除拉黑后可继续发消息',
  DM_BLOCKED_BY_PEER: '对方暂不接收你的消息', DM_LIMIT: '请等待对方回复', DM_TEXT_ONLY: '对方回复前仅可发送文字',
  INVALID_MESSAGE: '消息无效或超过限制', INVALID_ACTION: '不支持此操作', DM_UNAVAILABLE: '对方账号不可用',
  DM_CONFLICT: '消息标识已使用', DM_RECALL: '仅可撤回两分钟内自己发送的消息',
  TEXT_REJECTED: '文字未通过安全检查', CHAT_STORAGE_NOT_READY: '聊天集合尚未配置',
  CHAT_FAILED: '聊天服务暂不可用，请重试'
};
function fail(code) { throw Object.assign(new Error(code), { code }); }
function active(u) {
  return u?.status === 'active' && ['user','admin','student'].includes(u.role) && /^[1-9]\d{7}$/.test(u.accountId);
}
// 与 account-security 的会话票据、版本及撤销记录兼容。私信拒绝未完成注册的账号。
async function guard(scope, u, token, secret, now) {
  if (!active(u) || u.onboardingPending) fail('UNAUTHENTICATED');
  if (!token && !u.loginTwoStep) return;
  const reject = () => fail('SECURITY_REAUTH_REQUIRED');
  if (!/^[a-f0-9]{64}$/i.test(secret || '')) fail('CHAT_FAILED');
  if (typeof token !== 'string' ||
      !/^[\w-]{30,400}\.[a-f0-9]{64}$/.test(token)) reject();
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', Buffer.from(secret,'hex')).update('ticket\0'+body).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(mac,'hex'))) reject();
  const t = JSON.parse(Buffer.from(body,'base64url').toString());
  if (!['session','onboarding_session'].includes(t.kind) || t.uid !== u._id || t.rev !== (u.securityVersion || 0) ||
      !/^[a-f0-9]{32}$/.test(t.id) || !Number.isSafeInteger(t.exp) || t.exp <= now() ||
      await read(scope,'account_security','revoked_'+t.id)) reject();
}
function createChatService(db, options = {}) {
  const { now = Date.now, secret } = options;
  return async (event, identity) => {
    try {
      if (!identity?.openid) fail('UNAUTHENTICATED');
      const id = 'u_'+hash(identity.openid).slice(0,32);
      async function authenticate(scope) {
        const user = await read(scope,'users',id);
        await guard(scope,user,event.sessionToken,secret,now);
        if (event.viewer && event.viewer !== user.accountId) fail('UNAUTHENTICATED');
        return user;
      }
      const me = await authenticate(db);
      const data = await directMessages(db,event,me,{ ...options, now, authenticate, active, fail, openid: identity.openid });
      return { success:true, ...data };
    } catch (e) {
      const code = Object.hasOwn(errors,e.code) ? e.code :
        /-502005|collection.*(not exist|not found)|集合不存在/i.test(String(e.errCode)+' '+e.message) ? 'CHAT_STORAGE_NOT_READY' : 'CHAT_FAILED';
      return { success:false, code, message:errors[code] };
    }
  };
}
module.exports = { createChatService };
