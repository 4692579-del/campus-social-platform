const display = require('./display-cache');
// 小程序只通过云函数访问 users，不直接读写用户集合。
const SESSION_KEY = 'campus.session.v1';
const USER_SERVICE_FUNCTION = 'userServiceNode20';
const SESSION_PROOF_KEY = 'cui.security.session.v1';
const AUTH_ERRORS = ['ACCOUNT_DISABLED', 'NOT_REGISTERED', 'UNAUTHENTICATED', 'INVALID_ROLE', 'SECURITY_REAUTH_REQUIRED'];
let sessionChecked = true;
let managedSession = false;
let loginChallenge = null;
// 引导期间只在内存保留临时凭证，普通页面和自动会话恢复都不可见。
let onboardingLogin = null;
let deferChallengeSession = false;
let securityCache = null;
let securityRead = null;
let pendingLogin = null;
let pendingRestore = null;
let sessionVersion = 0;
const CACHE_MAX_AGE = 60 * 1000;
let profileCheckedAt = 0;
let accountInfoCache = null;
let certificationCache = null;
let pendingAccountInfo = null;
let pendingCertification = null;
let dataVersion = 0;
let storyVisibilityCache = null, pendingStoryVisibility = null;
let pendingStoryVisibilityWrite = null;
let aiUsageCache = null, pendingAIUsage = null, aiUsageRevision = 0;
const publicProfiles = new Map(), publicProfileReads = new Map();
const publicAccountInfos = new Map(), publicAccountInfoReads = new Map();
const medalsCache = new Map(), medalReads = new Map();
let medalsRevision = 0;
const unavailablePublicProfiles = new Set();
let publicProfileRevision = 0;
let searchEntry = null;
function searchSessionKey() { return `${getCachedUser()?._id || 'guest'}:${sessionVersion}`; }
function stageProfileSearch(accountId, scope) {
  if (!getCachedUser() || !/^[1-9][0-9]{7}$/.test(accountId || '')) return null;
  const ticket = { accountId, ...(scope === 'campus' ? { scope } : {}), session: searchSessionKey(), createdAt: Date.now() }; searchEntry = ticket; return ticket;
}
function cancelSearchEntry(ticket) { if (searchEntry === ticket) searchEntry = null; }
function consumeSearchEntry() {
  const value = searchEntry; searchEntry = null;
  return value && value.session === searchSessionKey() && Date.now() - value.createdAt < 30000 ? value : null;
}

function clearPublicProfiles() { publicAccountInfos.clear(); publicAccountInfoReads.clear(); publicProfiles.clear(); publicProfileReads.clear(); medalsCache.clear(); medalReads.clear(); medalsRevision++; unavailablePublicProfiles.clear(); publicProfileRevision++; }
function invalidatePublicProfile(accountId, { unavailable = false } = {}) {
  display.invalidateKeys('profile', key => ['user:', 'info:', 'medals:'].some(prefix => key === prefix + accountId));
  if (unavailable) { display.clear(undefined, 'square'); unavailablePublicProfiles.add(accountId); }
  publicAccountInfos.delete(accountId); publicAccountInfoReads.delete(accountId);
  publicProfiles.delete(accountId); publicProfileReads.delete(accountId);
  medalsCache.delete(accountId); medalReads.delete(accountId);
  publicProfileRevision++; medalsRevision++;
}
function getCachedPublicProfile(accountId) {
  const viewer = getCachedUser();
  if (!viewer || unavailablePublicProfiles.has(accountId)) return null;
  return publicProfiles.get(accountId)?.value || display.read(viewer._id, 'profile', 'user:' + accountId) || null;
}
function seedPublicProfile(author) {
  const viewer = getCachedUser();
  if (!viewer || !author || !/^[1-9][0-9]{7}$/.test(author.accountId || '') || publicProfiles.has(author.accountId) || unavailablePublicProfiles.has(author.accountId)) return;
  const saved = display.read(viewer._id, 'profile', 'user:' + author.accountId);
  publicProfiles.set(author.accountId, { time: 0, value: { ...saved, accountId: author.accountId, nickname: author.nickname || '', avatarFileID: author.avatarFileID || '', isVerified: Boolean(author.verified),
    ...(author.officialVerified === true ? { officialVerified: true } : {}) } });
  if (publicProfiles.size > 64) publicProfiles.delete(publicProfiles.keys().next().value);
}
function getPublicProfile(accountId, { force = false } = {}) {
  const viewer = getCachedUser();
  if (!viewer) return Promise.reject(Object.assign(new Error('请先登录后查看个人主页'), { code: 'UNAUTHENTICATED' }));
  if (!/^[1-9][0-9]{7}$/.test(accountId || '')) return Promise.reject(new Error('该用户暂不可查看'));
  const cached = publicProfiles.get(accountId);
  if (!force && cached && fresh(cached.time)) return Promise.resolve(cached.value);
  if (publicProfileReads.has(accountId)) return publicProfileReads.get(accountId);
  const version = sessionVersion, revision = publicProfileRevision, owner = viewer._id;
  const promise = request('getSquarePublicProfile', { accountId }, 'square').then(result => {
    if (version !== sessionVersion || getCachedUser()?._id !== owner) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    if (revision !== publicProfileRevision) throw Object.assign(new Error('资料已更新，请重试'), { code: 'PROFILE_CHANGED' });
    const profile = result && result.profile;
    if (!profile || profile.accountId !== accountId) throw new Error('个人主页读取失败，请更新云函数');
    unavailablePublicProfiles.delete(accountId);
    publicProfiles.delete(accountId); publicProfiles.set(accountId, { time: Date.now(), value: profile });
    if (publicProfiles.size > 64) publicProfiles.delete(publicProfiles.keys().next().value);
    display.write(owner, 'profile', 'user:' + accountId, profile);
    return profile;
  }).catch(error => {
    if (version === sessionVersion && error.code === 'PROFILE_NOT_FOUND') invalidatePublicProfile(accountId, { unavailable: true });
    throw error;
  }).finally(() => { if (publicProfileReads.get(accountId) === promise) publicProfileReads.delete(accountId); });
  publicProfileReads.set(accountId, promise);
  return promise;
}

function getCachedPublicAccountInfo(accountId) {
  const viewer = getCachedUser();
  if (!viewer || unavailablePublicProfiles.has(accountId)) return null;
  return publicAccountInfos.get(accountId)?.value || display.read(viewer._id, 'profile', 'info:' + accountId) || null;
}
function getPublicAccountInfo(accountId, { force = false } = {}) {
  const viewer = getCachedUser();
  if (!viewer) return Promise.reject(Object.assign(new Error('请先登录后查看账号信息'), { code: 'UNAUTHENTICATED' }));
  if (!/^[1-9][0-9]{7}$/.test(accountId || '')) return Promise.reject(new Error('账号地址不正确'));
  const cached = publicAccountInfos.get(accountId);
  if (!force && cached && fresh(cached.time)) return Promise.resolve(cached.value);
  if (publicAccountInfoReads.has(accountId)) return publicAccountInfoReads.get(accountId);
  const version = sessionVersion, revision = publicProfileRevision;
  const promise = request('getSquarePublicAccountInfo', { accountId }, 'square').then(result => {
    if (version !== sessionVersion || getCachedUser()?._id !== viewer._id) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    if (revision !== publicProfileRevision) throw Object.assign(new Error('资料已更新，请重试'), { code: 'PROFILE_CHANGED' });
    const info = result && result.accountInfo;
    if (!info || info.user?.accountId !== accountId || typeof info.user.isVerified !== 'boolean' || !info.nicknameHistory ||
      !(info.nicknameHistory.changeCount === null || Number.isSafeInteger(info.nicknameHistory.changeCount) && info.nicknameHistory.changeCount >= 0)) throw new Error('账号信息读取失败，请更新 userService 云函数');
    unavailablePublicProfiles.delete(accountId);
    publicAccountInfos.delete(accountId); publicAccountInfos.set(accountId, { value: info, time: Date.now() });
    if (publicAccountInfos.size > 64) publicAccountInfos.delete(publicAccountInfos.keys().next().value);
    display.write(viewer._id, 'profile', 'info:' + accountId, info);
    return info;
  }).catch(error => {
    if (version === sessionVersion && error.code === 'PROFILE_NOT_FOUND') invalidatePublicProfile(accountId, { unavailable: true });
    throw error;
  }).finally(() => { if (publicAccountInfoReads.get(accountId) === promise) publicAccountInfoReads.delete(accountId); });
  publicAccountInfoReads.set(accountId, promise); return promise;
}

function getCachedAIUsage() {
  const user = getCachedUser();
  return user && aiUsageCache && aiUsageCache.owner === user._id && Math.min(Date.parse(aiUsageCache.value.resetsAt), aiUsageCache.value.hourly ? Date.parse(aiUsageCache.value.hourly.resetsAt) : Infinity) > Date.now() ? aiUsageCache.value : null;
}
function invalidateAIUsage() {
  aiUsageRevision++;
  if (aiUsageCache) aiUsageCache.time = 0;
  pendingAIUsage = null;
}
async function getAIUsage({ force = false } = {}) {
  const user = getCachedUser();
  if (!user) throw Object.assign(new Error('登录后可查看使用额度'), { code: 'UNAUTHENTICATED' });
  const cached = getCachedAIUsage();
  if (!force && cached && Date.now() - aiUsageCache.time < 15000) return cached;
  if (pendingAIUsage) return pendingAIUsage;
  const version = sessionVersion, revision = aiUsageRevision, owner = user._id;
  const promise = request('getAIUsage', {}, 'aiUsage').then(value => {
    if (version !== sessionVersion || !getCachedUser() || getCachedUser()._id !== owner) throw new Error('登录状态已变更，请重新登录');
    if (revision !== aiUsageRevision) return getAIUsage({ force: false });
    if (!value || !Number.isFinite(value.usedPercent) || value.usedPercent < 0 || value.usedPercent > 100 || !Number.isFinite(Date.parse(value.resetsAt))) throw new Error('额度信息读取失败，请重试');
    if (value.hourly && (!Number.isFinite(value.hourly.usedPercent) || value.hourly.usedPercent < 0 || value.hourly.usedPercent > 100 || !Number.isFinite(Date.parse(value.hourly.resetsAt)))) throw new Error('额度信息读取失败，请重试');
    aiUsageCache = { owner, value, time: Date.now() };
    return value;
  }).finally(() => { if (pendingAIUsage === promise) pendingAIUsage = null; });
  pendingAIUsage = promise;
  return promise;
}

// 本地资料仅用于展示，受保护操作由云端校验实际身份。
function getCachedUser() {
  if (!sessionChecked) return null;
  const marker = wx.getStorageSync(SESSION_KEY);
  if (!marker) return null;
  const proof = wx.getStorageSync(SESSION_PROOF_KEY);
  if (proof && (proof.owner !== marker || proof.expiresAt <= Date.now())) return null;
  const app = getApp().globalData;
  if (typeof marker === 'string' && app.currentUser?._id !== marker) {
    const previous = display.read(marker, 'account', 'profile');
    app.currentUser = previous?._id === marker ? previous : null;
  }
  return app.currentUser || null;
}
function getCachedAccountInfo() {
  const user = getCachedUser();
  if (user && !accountInfoCache) { const value = display.read(user._id, 'profile', 'account'); if (value) accountInfoCache = { value, time: 0 }; }
  return user && accountInfoCache && accountInfoCache.value.user._id === user._id
    ? { ...accountInfoCache.value, user } : null;
}
function getCachedCertification() {
  const user = getCachedUser();
  return user && certificationCache && certificationCache.value.user._id === user._id
    ? { ...certificationCache.value, user } : null;
}
function fresh(time) { return time > 0 && Date.now() - time < CACHE_MAX_AGE; }

function cloudSession(storage = wx) {
  const proof = storage.getStorageSync?.(SESSION_PROOF_KEY);
  return proof && proof.owner === storage.getStorageSync(SESSION_KEY) && typeof proof.token === 'string'
    ? { sessionToken: proof.token } : {};
}

function rememberSession(user, proof) {
  if (proof) wx.setStorageSync(SESSION_PROOF_KEY, { ...proof, owner: user._id });
  sessionChecked = true;
  return remember(user);
}

function rejectSession(code) {
  if (AUTH_ERRORS.includes(code)) logout();
}

async function request(action, extra, resultKey = 'user', provisionalAuth) {
  const version = sessionVersion;
  const auth = provisionalAuth || (action === 'login' || action === 'completeSecurityLogin' ? {} : cloudSession());
  let response;
  try {
    response = await wx.cloud.callFunction({ name: USER_SERVICE_FUNCTION, data: { action, ...extra, ...auth } });
  } catch (error) {
    console.error('用户服务调用失败');
    throw new Error('连接失败，请稍后重试');
  }
  const result = response.result;
  if (!result || !result.success) {
    if (!provisionalAuth && version === sessionVersion && result && !extra?.loginTicket &&
        (!auth.sessionToken || auth.sessionToken === cloudSession().sessionToken)) rejectSession(result.code);
    const error = new Error((result && result.message) || '服务暂时不可用，请稍后重试');
    error.code = (result && result.code) || 'SERVICE_ERROR';
    if (result?.detail) error.detail = result.detail;
    throw error;
  }
  return resultKey === null ? result : result[resultKey];
}

function remember(user) {
  const previous = getCachedUser();
  if (previous && user && (previous._id !== user._id || previous.role !== user.role ||
      previous.schoolId !== user.schoolId || previous.certificationStatus !== user.certificationStatus)) {
    display.clear();
    require('./image-cache').clear();
    sessionVersion++;
    clearPublicProfiles();
  }
  if ((getApp().globalData.currentUser || {})._id !== (user || {})._id) { aiUsageCache = null; invalidateAIUsage(); }
  if (JSON.stringify(getApp().globalData.currentUser) !== JSON.stringify(user)) {
    clearPublicProfiles();
    dataVersion += 1;
    accountInfoCache = null;
    certificationCache = null;
    if (previous) display.clear(previous._id, 'profile');
    if (previous) display.clear(undefined, 'square');
  }
  profileCheckedAt = user ? Date.now() : 0;
  getApp().globalData.currentUser = user;
  if (user) {
    wx.setStorageSync(SESSION_KEY, user._id);
    display.write(user._id, 'account', 'profile', user, 7 * display.DAY);
  }
  else wx.removeStorageSync(SESSION_KEY);
  return user;
}

function isOnboardingLogin(attempt) {
  return Boolean(attempt && onboardingLogin === attempt && attempt.version === sessionVersion &&
    (!attempt.proof || attempt.proof.expiresAt > Date.now()));
}

function cancelOnboardingLogin(attempt) {
  if (!attempt || onboardingLogin !== attempt) return;
  onboardingLogin = null;
  if (attempt.proof?.token) request('revokeSecuritySession', {}, 'security', { sessionToken: attempt.proof.token }).catch(() => {});
}

function stageOnboardingLogin(user, proof) {
  if (wx.getStorageSync(SESSION_KEY)) logout();
  else cancelOnboardingLogin(onboardingLogin);
  onboardingLogin = { user, proof, version: sessionVersion };
  return user;
}

function getOnboardingLogin() {
  return isOnboardingLogin(onboardingLogin) ? onboardingLogin : null;
}

async function requestOnboarding(attempt, action, data, resultKey) {
  const requireCurrent = () => {
    if (!isOnboardingLogin(attempt)) throw Object.assign(new Error('请重新登录'), { code: 'SESSION_CHANGED' });
  };
  requireCurrent();
  const auth = attempt.proof ? { sessionToken: attempt.proof.token } : {};
  let value;
  try {
    value = await request(action, data, resultKey, auth);
  } catch (error) {
    if (AUTH_ERRORS.includes(error.code) && onboardingLogin === attempt) cancelOnboardingLogin(attempt);
    throw error;
  }
  requireCurrent();
  return value;
}

async function prepareOnboardingSession(attempt) {
  if (!attempt?.proof) return null;
  let session;
  try {
    ({ session } = await requestOnboarding(attempt, 'completeOnboardingLogin', {}, 'security'));
  } catch (error) {
    if (error.code === 'INVALID_ACTION') throw new Error('登录服务版本不匹配，请稍后重试');
    throw error;
  }
  if (!session?.token || !(session.expiresAt > Date.now())) throw new Error('登录会话未能确认，请重试');
  return session;
}

async function confirmOnboardingSession(attempt, session) {
  if (!isOnboardingLogin(attempt)) throw new Error('请重新登录');
  if (!attempt.proof) return;
  if (!session?.token) throw new Error('请重新登录');
  const result = await request('confirmOnboardingLogin', {}, 'security', { sessionToken: session.token });
  if (!isOnboardingLogin(attempt)) throw new Error('请重新登录');
  if (result?.confirmed !== true) throw new Error('登录会话未能确认，请重试');
}

function commitOnboardingLogin(attempt, user, session) {
  if (!isOnboardingLogin(attempt) || user?._id !== attempt.user._id ||
      (attempt.proof && (!session?.token || !(session.expiresAt > Date.now())))) throw new Error('请重新登录');
  if (!session) wx.removeStorageSync(SESSION_PROOF_KEY);
  const committed = rememberSession(user, session);
  onboardingLogin = null;
  dataVersion += 1;
  return committed;
}

function login({ deferSession = false, isCurrent = () => true } = {}) {
  if (pendingLogin) return pendingLogin;
  const version = sessionVersion;
  const promise = request('login', deferSession ? { deferSession, onboarding: 'first-login' } : {}, null).then(result => {
    if (version !== sessionVersion || !isCurrent()) throw new Error('登录已取消，请重试');
    if (result.challenge) {
      logout();
      loginChallenge = result.challenge;
      deferChallengeSession = deferSession;
      throw Object.assign(new Error('请完成邮箱两步验证'), { code: 'SECURITY_LOGIN_CHALLENGE' });
    }
    const user = result.user;
    if (!user?._id) return user;
    if (result.onboardingRequired === true && !deferSession) {
      throw Object.assign(new Error('请在登录页面完成新手引导'), { code: 'ONBOARDING_REQUIRED' });
    }
    dataVersion += 1;
    loginChallenge = null;
    if (deferSession && result.onboardingRequired !== false) {
      return stageOnboardingLogin(user, result.session);
    }
    cancelOnboardingLogin(onboardingLogin);
    if (!result.session) wx.removeStorageSync(SESSION_PROOF_KEY);
    return rememberSession(user, result.session);
  }).finally(() => { if (pendingLogin === promise) pendingLogin = null; });
  pendingLogin = promise;
  return pendingLogin;
}

function loginWithEmail({ deferSession = false, isCurrent = () => true } = {}) {
  if (pendingLogin) return pendingLogin;
  const version = sessionVersion;
  const promise = request('login', { method: 'email' }, null).then(result => {
    if (version !== sessionVersion || !isCurrent()) throw new Error('登录已取消，请重试');
    if (!result.challenge) throw new Error('无法发起邮箱登录，请重试');
    logout();
    loginChallenge = result.challenge;
    deferChallengeSession = deferSession;
    return result.challenge;
  }).finally(() => { if (pendingLogin === promise) pendingLogin = null; });
  pendingLogin = promise;
  return pendingLogin;
}

function restore({ force = true } = {}) {
  const owner = wx.getStorageSync(SESSION_KEY);
  if (!owner) return Promise.resolve(null);
  const cached = getCachedUser();
  if (!force && cached && fresh(profileCheckedAt)) return Promise.resolve(cached);
  if (pendingRestore) return pendingRestore;
  const version = sessionVersion;
  const revision = dataVersion;
  const promise = request('getProfile', managedSession ? { securityClient: true, restoreOwner: owner } : {}, null).then(result => {
    if (version !== sessionVersion) return null;
    if (revision !== dataVersion) return getCachedUser();
    const user = result.user;
    if (managedSession && (!user || user._id !== owner)) {
      logout();
      throw Object.assign(new Error('微信账号已变更，请重新登录'), { code: 'SECURITY_REAUTH_REQUIRED' });
    }
    return rememberSession(user, result.session);
  }).finally(() => { if (pendingRestore === promise) pendingRestore = null; });
  pendingRestore = promise;
  return pendingRestore;
}

function startSessionValidation() {
  managedSession = true;
  sessionChecked = !wx.getStorageSync(SESSION_KEY);
  return restore({ force: false });
}

async function completeSecurityLogin(challenge, verification, isCurrent = () => true) {
  if (challenge !== loginChallenge) throw new Error('登录请求已失效，请重新登录');
  const version = sessionVersion;
  const result = await request('completeSecurityLogin', {
    loginTicket: challenge.token, verification, ...(deferChallengeSession ? { deferSession: true, onboarding: 'first-login' } : {}),
  }, null);
  if (version !== sessionVersion || challenge !== loginChallenge || !isCurrent()) throw new Error('登录已取消，请重试');
  if (!result.user?._id || !result.session?.token) throw new Error('登录信息读取失败，请重试');
  loginChallenge = null;
  const deferred = deferChallengeSession;
  deferChallengeSession = false;
  if (result.onboardingRequired === true && !deferred) {
    throw Object.assign(new Error('请在登录页面完成新手引导'), { code: 'ONBOARDING_REQUIRED' });
  }
  if (deferred && result.onboardingRequired !== false) {
    return stageOnboardingLogin(result.user, result.session);
  }
  dataVersion++;
  return rememberSession(result.user, result.session);
}

async function securityRequest(action, input = {}) {
  const version = sessionVersion;
  const proof = cloudSession().sessionToken;
  const owner = getCachedUser();
  const result = await request(action, input, 'security');
  if (sessionVersion !== version || proof !== cloudSession().sessionToken) {
    throw Object.assign(new Error('登录状态已变更，请重试'), { code: 'SESSION_CHANGED' });
  }
  if (result?.session && owner) rememberSession(owner, result.session);
  if (action === 'updateAccountSecurity' && result?.settings && owner) {
    securityCache = { owner: owner._id, value: result.settings, time: Date.now() };
  }
  return result;
}

function getCachedAccountSecurity() {
  return securityCache?.owner === getCachedUser()?._id ? securityCache?.value : null;
}

function getAccountSecurity({ force = false } = {}) {
  const owner = getCachedUser()?._id;
  if (!owner) return Promise.resolve(null);
  if (!force && securityCache?.owner === owner && fresh(securityCache.time)) return Promise.resolve(securityCache.value);
  if (securityRead?.owner === owner) return securityRead.promise;
  const previous = securityCache;
  const promise = securityRequest('getAccountSecurity').then(value => {
    if (securityCache !== previous && securityCache?.owner === owner) return securityCache.value;
    securityCache = { owner, value, time: Date.now() };
    return value;
  }).finally(() => { if (securityRead?.promise === promise) securityRead = null; });
  securityRead = { owner, promise };
  return promise;
}

async function getPrivateMediaUrls(fileList) {
  const owner = getCachedUser()?._id;
  if (!owner) throw new Error('请登录后查看草稿媒体');
  const version = sessionVersion;
  const files = await request('getPrivateMediaUrls', { fileList }, 'privateMedia');
  if (version !== sessionVersion || owner !== getCachedUser()?._id) throw new Error('登录状态已变更');
  return files;
}

async function signOut() {
  const version = sessionVersion;
  if (cloudSession().sessionToken) {
    try { await securityRequest('revokeSecuritySession'); }
    catch (error) { if (version === sessionVersion) throw error; }
  }
  if (version === sessionVersion) logout();
}

async function updateProfile(profile) {
  const version = sessionVersion;
  const user = await request('updateProfile', { profile });
  if (version !== sessionVersion) throw new Error('登录状态已变更，请重新登录');
  if (profile.interests && JSON.stringify(user?.interests) !== JSON.stringify(profile.interests)) {
    throw new Error('兴趣保存未确认，请重试');
  }
  dataVersion += 1;
  return remember(user);
}

function getCachedStoryVisibility() {
  const session = searchSessionKey();
  if (pendingStoryVisibilityWrite?.session === session) return pendingStoryVisibilityWrite.hours;
  return storyVisibilityCache?.session === session ? storyVisibilityCache.hours : null;
}

function getStoryVisibility() {
  if (!getCachedUser()) return Promise.resolve(null);
  const session = searchSessionKey();
  const write = pendingStoryVisibilityWrite;
  if (write?.session === session) {
    const refresh = () => session === searchSessionKey() ? getStoryVisibility() : null;
    return write.promise.then(refresh, refresh);
  }
  const cached = storyVisibilityCache;
  if (cached?.session === session && fresh(cached.time)) return Promise.resolve(cached.hours);
  if (pendingStoryVisibility?.session === session) return pendingStoryVisibility.promise;
  const promise = request('getStoryVisibility', {}, 'storyVisibilityHours').then(hours => {
    if (session !== searchSessionKey()) return null;
    if (storyVisibilityCache !== cached && storyVisibilityCache?.session === session) return storyVisibilityCache.hours;
    if (![24, 72, 168].includes(hours)) throw new Error('可见范围读取失败，请重试');
    storyVisibilityCache = { session, hours, time: Date.now() };
    return hours;
  }).finally(() => { if (pendingStoryVisibility?.promise === promise) pendingStoryVisibility = null; });
  pendingStoryVisibility = { session, promise };
  return promise;
}

async function setStoryVisibility(hours) {
  if (!getCachedUser()) throw new Error('请先登录后设置可见范围');
  if (![24, 72, 168].includes(hours)) throw new Error('可见范围无效');
  const session = searchSessionKey();
  const previous = pendingStoryVisibilityWrite;
  const write = { session, hours };
  pendingStoryVisibilityWrite = write;
  write.promise = (async () => {
    try {
      if (previous?.session === session) await previous.promise.catch(() => {});
      if (session !== searchSessionKey()) throw new Error('登录状态已变更');
      const saved = await request('setStoryVisibility', { hours }, 'storyVisibilityHours');
      if (session !== searchSessionKey()) throw new Error('登录状态已变更');
      if (saved !== hours) throw new Error('可见范围保存失败，请重试');
      storyVisibilityCache = { session, hours: saved, time: Date.now() };
      return saved;
    } finally {
      if (pendingStoryVisibilityWrite === write) pendingStoryVisibilityWrite = null;
    }
  })();
  return write.promise;
}

function logout() {
  cancelOnboardingLogin(onboardingLogin);
  loginChallenge = null;
  deferChallengeSession = false;
  sessionChecked = true;
  securityRead = null;
  securityCache = null;
  wx.removeStorageSync(SESSION_PROOF_KEY);
  require('./image-cache').clear();
  display.clear();
  sessionVersion += 1;
  dataVersion += 1;
  pendingLogin = null;
  pendingRestore = null;
  pendingAccountInfo = null;
  pendingCertification = null;
  storyVisibilityCache = null;
  pendingStoryVisibility = null;
  pendingStoryVisibilityWrite = null;
  aiUsageCache = null;
  invalidateAIUsage();
  remember(null);
}

async function updateCover(coverFileID) {
  if (!wx.getStorageSync(SESSION_KEY)) {
    const error = new Error('请先登录后设置封面');
    error.code = 'UNAUTHENTICATED';
    throw error;
  }
  const version = sessionVersion;
  const user = await request('updateCover', { coverFileID });
  if (version !== sessionVersion) throw new Error('登录状态已变更，请重新登录');
  dataVersion += 1;
  return remember(user);
}

// 这只是服务入口，访问权限必须由云函数检查，不能由客户端决定。
function getAdminDashboard() {
  return request('getAdminDashboard', {}, 'dashboard');
}

async function getAccountInfo({ force = true } = {}) {
  if (!wx.getStorageSync(SESSION_KEY)) {
    const error = new Error('请先到“我的”页面登录');
    error.code = 'UNAUTHENTICATED';
    throw error;
  }
  const cached = getCachedAccountInfo();
  if (!force && cached && fresh(accountInfoCache.time)) return cached;
  if (pendingAccountInfo) return pendingAccountInfo;
  const version = sessionVersion;
  const revision = dataVersion;
  const promise = request('getAccountInfo', {}, 'accountInfo').then(info => {
    if (version !== sessionVersion) throw new Error('登录状态已变更，请重新登录');
    if (!info || !info.user || !info.nicknameHistory) throw new Error('账号信息读取失败，请重试');
    if (revision !== dataVersion) throw new Error('账号资料已更新，请重新读取');
    remember(info.user);
    accountInfoCache = { value: info, time: Date.now() };
    display.write(info.user._id, 'profile', 'account', info);
    return info;
  }).finally(() => { if (pendingAccountInfo === promise) pendingAccountInfo = null; });
  pendingAccountInfo = promise;
  return promise;
}

async function findUserByAccountId(accountId) {
  if (!wx.getStorageSync(SESSION_KEY)) throw new Error('请先登录');
  const version = sessionVersion;
  const result = await request('findUserByAccountId', { accountId }, 'searchResult');
  if (version !== sessionVersion) throw new Error('登录状态已变更，请重新登录');
  return result;
}

async function certificationRequest(action, application) {
  const version = sessionVersion;
  const revision = dataVersion;
  const result = await request(action, application ? { application } : {}, 'certification');
  if (version !== sessionVersion) throw new Error('登录状态已变更，请重新登录');
  if (!result || !result.user) throw new Error('认证信息读取失败，请重试');
  if (action === 'getCertification' && revision !== dataVersion) throw new Error('认证资料已更新，请重新读取');
  if (action !== 'getCertification') dataVersion += 1;
  remember(result.user);
  certificationCache = { value: result, time: Date.now() };
  return result;
}

function getCertification({ force = true } = {}) {
  const cached = getCachedCertification();
  if (!force && cached && fresh(certificationCache.time)) return Promise.resolve(cached);
  if (pendingCertification) return pendingCertification;
  const promise = certificationRequest('getCertification').finally(() => {
    if (pendingCertification === promise) pendingCertification = null;
  });
  pendingCertification = promise;
  return promise;
}
function submitCertification(application) { return certificationRequest('submitCertification', application); }
function withdrawCertification(applicationId, revision, status) {
  if (!wx.getStorageSync(SESSION_KEY)) {
    const error = new Error('请先到“我的”页面登录');
    error.code = 'UNAUTHENTICATED';
    return Promise.reject(error);
  }
  return certificationRequest('withdrawCertification', { applicationId, revision, status });
}

async function reviewRequest(action, data) {
  if (!wx.getStorageSync(SESSION_KEY)) {
    const error = new Error('请先到“我的”页面登录');
    error.code = 'UNAUTHENTICATED';
    throw error;
  }
  const version = sessionVersion;
  const result = await request(action, data, 'reviewResult');
  if (version !== sessionVersion) {
    const error = new Error('登录状态已变更，请重新登录');
    error.code = 'UNAUTHENTICATED';
    throw error;
  }
  if (!result) throw new Error('审核信息读取失败，请重试');
  return result;
}
function listCertifications(status, offset = 0) { return reviewRequest('listCertifications', { status, offset }); }
function getCertificationDetail(applicationId) { return reviewRequest('getCertificationDetail', { applicationId }); }
function getCertificationProof(applicationId, revision) { return reviewRequest('getCertificationProof', { applicationId, revision }); }
function reviewCertification(applicationId, revision, review) {
  return reviewRequest('reviewCertification', { applicationId, revision, review });
}

function getCachedMedals(accountId = '') {
  const viewer = getCachedUser();
  if (!viewer || unavailablePublicProfiles.has(accountId)) return null;
  const key = accountId && accountId !== viewer.accountId ? accountId : 'self';
  const entry = medalsCache.get(key);
  return entry && entry.owner === viewer._id ? entry.value : display.read(viewer._id, 'profile', 'medals:' + key);
}

function getMedals(accountId = '', { force = false } = {}) {
  const viewer = getCachedUser();
  if (!viewer) return Promise.reject(Object.assign(new Error('请先登录后查看勋章'), { code: 'UNAUTHENTICATED' }));
  const targetId = accountId && accountId !== viewer.accountId ? accountId : '';
  const key = targetId || 'self';
  const entry = medalsCache.get(key);
  if (!force && entry && entry.owner === viewer._id && fresh(entry.time)) return Promise.resolve(entry.value);
  if (medalReads.has(key)) return medalReads.get(key);
  const version = sessionVersion, revision = medalsRevision, owner = viewer._id;
  const promise = request('getMedals', targetId ? { accountId: targetId } : {}, 'medals').then(result => {
    if (version !== sessionVersion || !getCachedUser() || getCachedUser()._id !== owner) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    if (revision !== medalsRevision) {
      if (targetId && unavailablePublicProfiles.has(targetId)) throw Object.assign(new Error('勋章暂不可查看'), { code: 'PROFILE_NOT_FOUND' });
      if (medalReads.get(key) === promise) medalReads.delete(key);
      return getMedals(accountId, { force: false });
    }
    if (!result || !Array.isArray(result.unlockedIds) || !Array.isArray(result.equippedIds)) throw new Error('勋章数据读取失败，请更新 userService 云函数');
    display.write(owner, 'profile', 'medals:' + key, result);
    medalsCache.set(key, { owner, value: result, time: Date.now() });
    if (!targetId) {
      const current = getCachedUser();
      if (current && JSON.stringify(current.equippedMedals || []) !== JSON.stringify(result.equippedIds)) {
        getApp().globalData.currentUser = { ...current, equippedMedals: result.equippedIds };
      }
    }
    return result;
  }).catch(error => {
    if (targetId && version === sessionVersion && error.code === 'PROFILE_NOT_FOUND') invalidatePublicProfile(targetId, { unavailable: true });
    throw error;
  }).finally(() => { if (medalReads.get(key) === promise) medalReads.delete(key); });
  medalReads.set(key, promise);
  return promise;
}

async function setEquippedMedals(medalIds) {
  const viewer = getCachedUser();
  if (!viewer) throw Object.assign(new Error('请先登录后佩戴勋章'), { code: 'UNAUTHENTICATED' });
  const version = sessionVersion, owner = viewer._id;
  const result = await request('setEquippedMedals', { medalIds }, 'medals');
  if (version !== sessionVersion || !getCachedUser() || getCachedUser()._id !== owner) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
  if (!result || !Array.isArray(result.equippedIds)) throw new Error('佩戴状态保存失败，请重试');
  medalsRevision++;
  if (result.user) remember(result.user);
  display.write(owner, 'profile', 'medals:self', result);
  medalsCache.set('self', { owner, value: { accountId: result.accountId || viewer.accountId || '', unlockedIds: result.unlockedIds || [], equippedIds: result.equippedIds }, time: Date.now() });
  return result;
}

module.exports = { stageProfileSearch, cancelSearchEntry, consumeSearchEntry, searchSessionKey, getCachedPublicAccountInfo, getPublicAccountInfo, invalidatePublicProfile, getCachedPublicProfile, seedPublicProfile, getPublicProfile, getCachedMedals, getMedals, setEquippedMedals, login, loginWithEmail, restore, getSessionVersion: () => sessionVersion, getCachedUser, getCachedAIUsage, getAIUsage, invalidateAIUsage, getCachedAccountInfo, getCachedCertification, updateProfile, updateCover, logout, getAccountInfo, findUserByAccountId, getAdminDashboard, getCertification, submitCertification, withdrawCertification,
  listCertifications, getCertificationDetail, getCertificationProof, reviewCertification,
  getCachedStoryVisibility, getStoryVisibility, setStoryVisibility, USER_SERVICE_FUNCTION, cloudSession, rejectSession,
  startSessionValidation, signOut, securityRequest, completeSecurityLogin, getPrivateMediaUrls, getCachedAccountSecurity, getAccountSecurity,
  getOnboardingLogin, isOnboardingLogin, requestOnboarding, prepareOnboardingSession, confirmOnboardingSession,
  commitOnboardingLogin, cancelOnboardingLogin,
  getLoginChallenge: () => loginChallenge, cancelLoginChallenge: challenge => { if (loginChallenge === challenge) loginChallenge = null; } };
