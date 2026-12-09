const users = require('./user');
const images = require('./image-cache');
const mock = require('./onboarding-mock');
const { normalizeInterestIds } = require('../utils/interests');
const { RECOMMENDED_ACCOUNTS } = require('../utils/onboarding-recommendations');
const {
  GENDER_REQUIRED_MESSAGE,
  WELCOME_STEP_INDEX,
  MIN_INTEREST_COUNT,
  INTEREST_REQUIRED_MESSAGE,
  validateNickname,
  normalizeGender,
  clampStepIndex,
  isDeveloperToolsEnabled,
} = require('../utils/onboarding-profile');

// 统一入驻引导适配器：
// - test 模式：与真实账号数据完全隔离，所有读写仅落在本机独立测试存储中。
// - production 模式：绑定本次登录会话，复用真实资料和关注接口。
const MIN_FOLLOW_COUNT = 2;
const RECOMMENDATION_COUNT = RECOMMENDED_ACCOUNTS.length;
function createOnboardingAdapter({ mode = 'test', step = WELCOME_STEP_INDEX, fresh = false } = {}) {
  const isTest = mode !== 'production';

  if (isTest && !isDeveloperToolsEnabled()) {
    throw Object.assign(new Error('正式发布环境不开放入驻测试模式'), { code: 'DEV_TOOLS_DISABLED' });
  }

  const attempt = isTest ? null : users.getOnboardingLogin();
  let uploadedAvatar;
  let committedUser;
  let committedVersion;
  const current = () => isTest || (committedUser
    ? users.getCachedUser()?._id === committedUser._id && users.getSessionVersion() === committedVersion
    : users.isOnboardingLogin(attempt));
  function requireSession() {
    if (!current()) throw Object.assign(new Error('登录状态已变更，请重新登录'), { code: 'SESSION_CHANGED' });
  }
  const preferencesKey = () => 'cui.onboarding.preferences.v1.' + attempt.user._id;
  const request = (action, data, key = 'square') => users.requestOnboarding(attempt, action, data, key);

  return {
    mode: isTest ? 'test' : 'production',
    isTest,
    isCurrent: current,
    cancel() { if (!isTest && !committedUser) users.cancelOnboardingLogin(attempt); },

    async loadInitialState() {
      if (isTest) {
        const realUser = users.getCachedUser();
        const state = fresh
          ? mock.startFullTestFlow(realUser)
          : mock.preparePreviewState(step, realUser);
        return {
          step: clampStepIndex(fresh ? WELCOME_STEP_INDEX : step),
          profile: { ...state.profile },
          interests: [...state.interests],
          followedIds: [...state.followedIds],
          completed: state.completed,
        };
      }

      requireSession();
      const user = attempt.user;
      let preferences;
      try { preferences = wx.getStorageSync(preferencesKey()); } catch (_) {}
      return {
        step: WELCOME_STEP_INDEX,
        profile: {
          avatar: user?.avatarFileID || mock.DEFAULT_AVATAR,
          nickname: user?.nickname && user.nickname !== '校园新同学' ? user.nickname : '',
          gender: normalizeGender(user.gender || preferences?.gender),
          fixed: user.xiaocuiProfile === true,
        },
        interests: normalizeInterestIds(user.interests || preferences?.interests),
        followedIds: [],
      };
    },

    async loadRecommendations(selectedInterests, followedIds) {
      if (isTest) {
        const overrides = {};
        if (typeof users.getCachedPublicProfile === 'function') {
          for (const item of mock.MOCK_RECOMMENDED_USERS) {
            const cached = users.getCachedPublicProfile(item.accountId);
            if (cached) overrides[item.accountId] = cached;
          }
        }
        return mock.buildMockRecommendations(selectedInterests, followedIds, overrides);
      }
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
        avatar: await images.resolve(item.avatarFileID || mock.DEFAULT_AVATAR).catch(() => mock.DEFAULT_AVATAR),
        followed: states.some(state => state.accountId === item.accountId && state.following),
      })));
      requireSession();
      return cards;
    },

    async saveStepProgress({ step: nextStep, profile, interests, followedIds }) {
      if (!isTest) return;
      const safeInterests = normalizeInterestIds(interests);
      const safeProfile = {
        avatar: profile?.avatar || mock.DEFAULT_AVATAR,
        nickname: typeof profile?.nickname === 'string' ? profile.nickname.trim() : '',
        gender: normalizeGender(profile?.gender),
      };
      return mock.updateTestState({
        currentStep: clampStepIndex(nextStep),
        profile: safeProfile,
        interests: safeInterests,
        followedIds: Array.isArray(followedIds) ? followedIds : [],
      });
    },

    async setFollow(accountId, nextFollowing, followedIds) {
      if (isTest) {
        mock.updateTestState({ followedIds });
        return;
      }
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
      if (isTest) {
        mock.updateTestState({
          currentStep: 3,
          completed: true,
          completedAt: Date.now(),
          profile: {
            avatar: profile?.avatar || mock.DEFAULT_AVATAR,
            nickname: check.value,
            gender,
          },
          interests: safeInterests,
          followedIds: safeFollowed,
        });
        return { destination: 'developer-tools' };
      }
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
