const users = require('../../services/user');
const images = require('../../services/image-cache');
const { normalizeInterestIds } = require('./interests');
const { RECOMMENDED_ACCOUNTS } = require('./onboarding-recommendations');
const {
  GENDER_REQUIRED_MESSAGE,
  MIN_INTEREST_COUNT,
  INTEREST_REQUIRED_MESSAGE,
  validateNickname,
  normalizeGender,
  DEFAULT_AVATAR,
} = require('./onboarding-profile');

const MIN_FOLLOW_COUNT = 2;
const RECOMMENDATION_COUNT = RECOMMENDED_ACCOUNTS.length;
function createOnboardingAdapter() {
  const attempt = users.getOnboardingLogin();
  let uploadedAvatar;
  let committedUser;
  let committedVersion;
  const current = () => committedUser
    ? users.getCachedUser()?._id === committedUser._id && users.getSessionVersion() === committedVersion
    : users.isOnboardingLogin(attempt);
  function requireSession() {
    if (!current()) throw Object.assign(new Error('登录状态已变更，请重新登录'), { code: 'SESSION_CHANGED' });
  }
  const preferencesKey = () => 'cui.onboarding.preferences.v1.' + attempt.user._id;
  const request = (action, data, key = 'square') => users.requestOnboarding(attempt, action, data, key);

  return {
    isCurrent: current,
    cancel() { if (!committedUser) users.cancelOnboardingLogin(attempt); },

    async loadInitialState() {
      requireSession();
      const user = attempt.user;
      let preferences;
      try { preferences = wx.getStorageSync(preferencesKey()); } catch (_) {}
      return {
        profile: {
          avatar: user?.avatarFileID || DEFAULT_AVATAR,
          nickname: user?.nickname && user.nickname !== '校园新同学' ? user.nickname : '',
          gender: normalizeGender(user.gender || preferences?.gender),
          fixed: user.xiaocuiProfile === true,
        },
        interests: normalizeInterestIds(user.interests || preferences?.interests),
      };
    },

    async loadRecommendations() {
      requireSession();
      const viewerId = attempt.user.accountId;
      const candidateIds = RECOMMENDED_ACCOUNTS.map(item => item.accountId).filter(id => id !== viewerId);
      const profiles = await Promise.all(candidateIds.map(async accountId => {
        try {
          const { profile } = await request('getSquarePublicProfile', { accountId });
          if (profile?.accountId !== accountId) throw new Error('推荐资料读取失败，请重试');
          if (!profile.blocked) return profile;
        } catch (error) {
          if (error.code !== 'PROFILE_NOT_FOUND') throw error;
        }
        return null;
      }));
      requireSession();
      const recommendations = profiles.filter(Boolean);
      if (recommendations.length < RECOMMENDATION_COUNT) {
        const { items } = await request('listSquarePosts', { offset: 0 });
        requireSession();
        for (const { author } of items) {
          if (!author?.accountId || author.accountId === viewerId
            || recommendations.some(item => item.accountId === author.accountId)) continue;
          recommendations.push({ ...author, isVerified: author.verified, matchTag: '活跃于动态广场' });
          if (recommendations.length === RECOMMENDATION_COUNT) break;
        }
      }
      if (recommendations.length < RECOMMENDATION_COUNT) throw new Error('可推荐的账号不足，请重试');
      const accountIds = recommendations.map(item => item.accountId);
      const { items: states } = await request('getSquareFollowStates', { accountIds });
      requireSession();
      if (!accountIds.every(accountId => states?.some(state => state.accountId === accountId && typeof state.following === 'boolean'))) {
        throw new Error('关注状态暂不可用，请重试');
      }
      const cards = await Promise.all(recommendations.map(async item => ({
        ...item,
        avatar: await images.resolve(item.avatarFileID || DEFAULT_AVATAR).catch(() => DEFAULT_AVATAR),
        followed: states.some(state => state.accountId === item.accountId && state.following),
      })));
      requireSession();
      return cards;
    },

    async setFollow(accountId, nextFollowing) {
      const { state } = await request('setSquareFollow', { accountId, following: nextFollowing });
      if (state?.accountId !== accountId || state.following !== nextFollowing) throw new Error('关注状态确认失败，请重试');
    },

    async completeOnboarding({ profile, interests, followedIds, isActive = () => true }) {
      const check = validateNickname(profile?.nickname);
      if (!check.ok) throw Object.assign(new Error(check.message), { code: 'INVALID_NICKNAME' });
      const gender = normalizeGender(profile?.gender);
      if (!gender) throw Object.assign(new Error(GENDER_REQUIRED_MESSAGE), { code: 'INVALID_GENDER' });
      const safeInterests = normalizeInterestIds(interests);
      const safeFollowed = Array.isArray(followedIds) ? [...new Set(followedIds)] : [];
      requireSession();
      if (!isActive()) return;
      if (safeInterests.length < MIN_INTEREST_COUNT) throw new Error(INTEREST_REQUIRED_MESSAGE);
      if (safeFollowed.length < MIN_FOLLOW_COUNT) throw new Error('请至少关注 2 位用户');
      let user = await request('getProfile', {}, 'user');
      if (user?._id !== attempt.user._id) throw new Error('登录状态已变更，请重新登录');
      if (!isActive()) return;
      let avatarFileID = user.avatarFileID || '';
      if (!user.xiaocuiProfile && profile.avatarPath) {
        if (uploadedAvatar?.path !== profile.avatarPath) {
          const filename = Date.now() + '-' + Math.random().toString(36).slice(2, 10) + '.png';
          const upload = await wx.cloud.uploadFile({ cloudPath: 'avatars/' + user._id + '/' + filename, filePath: profile.avatarPath });
          requireSession();
          if (!isActive()) return;
          if (!upload?.fileID) throw new Error('头像上传失败，请重试');
          uploadedAvatar = { path: profile.avatarPath, fileID: upload.fileID };
        }
        avatarFileID = uploadedAvatar.fileID;
      }
      if (!user.xiaocuiProfile && (check.value !== user.nickname || avatarFileID !== (user.avatarFileID || ''))) {
        user = await request('updateProfile', { profile: { nickname: check.value, avatarFileID } }, 'user');
        requireSession();
        if (user?._id !== attempt.user._id) throw new Error('资料保存结果无效，请重试');
        attempt.user = user;
      }
      if (!isActive()) return;
      wx.setStorageSync(preferencesKey(), { gender, interests: safeInterests });
      const session = await users.prepareOnboardingSession(attempt);
      return { user, session };
    },

    async commit({ user, session }) {
      await users.confirmOnboardingSession(attempt, session);
      committedUser = users.commitOnboardingLogin(attempt, user, session);
      committedVersion = users.getSessionVersion();
      return committedUser;
    },
  };
}

module.exports = { createOnboardingAdapter, MIN_FOLLOW_COUNT };
