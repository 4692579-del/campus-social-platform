const users = require('./user');
const mock = require('./onboarding-mock');
const { normalizeInterestIds } = require('../utils/interests');
const {
  GENDER_REQUIRED_MESSAGE,
  WELCOME_STEP_INDEX,
  validateNickname,
  normalizeGender,
  clampStepIndex,
  isDeveloperToolsEnabled,
} = require('../utils/onboarding-profile');

// 统一入驻引导适配器：
// - test 模式：与真实账号数据完全隔离，所有读写仅落在本机独立测试存储中。
// - production 模式：预留正式业务接入接口，本阶段不接管登录流程。
function createOnboardingAdapter({ mode = 'test', step = WELCOME_STEP_INDEX, fresh = false } = {}) {
  const isTest = mode !== 'production';

  if (isTest && !isDeveloperToolsEnabled()) {
    throw Object.assign(new Error('正式发布环境不开放入驻测试模式'), { code: 'DEV_TOOLS_DISABLED' });
  }

  return {
    mode: isTest ? 'test' : 'production',
    isTest,

    async loadInitialState() {
      const realUser = users.getCachedUser();
      if (isTest) {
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

      // 正式模式预留：读取服务端用户状态（含真实 onboardingCompleted / profile / interests），不依赖纯本地缓存。
      const user = realUser || await users.restore({ force: false });
      return {
        step: clampStepIndex(step),
        profile: {
          avatar: user?.avatarFileID || mock.DEFAULT_AVATAR,
          nickname: user?.nickname && user.nickname !== '校园新同学' ? user.nickname : '',
          gender: normalizeGender(user?.gender),
        },
        interests: normalizeInterestIds(user?.interests),
        followedIds: [],
        completed: Boolean(user?.onboardingCompleted),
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
      // 正式模式预留：调用服务端推荐接口（按同校 -> 共同兴趣 -> 活跃优质作者 -> 官方账号排序，过滤本人/已关注/封禁/拉黑）。
      return [];
    },

    async saveStepProgress({ step: nextStep, profile, interests, followedIds }) {
      const safeInterests = normalizeInterestIds(interests);
      const safeProfile = {
        avatar: profile?.avatar || mock.DEFAULT_AVATAR,
        nickname: typeof profile?.nickname === 'string' ? profile.nickname.trim() : '',
        gender: normalizeGender(profile?.gender),
      };
      if (isTest) {
        return mock.updateTestState({
          currentStep: clampStepIndex(nextStep),
          profile: safeProfile,
          interests: safeInterests,
          followedIds: Array.isArray(followedIds) ? followedIds : [],
        });
      }
      // 正式模式预留：持久化当前步骤草稿/资料/兴趣到服务端以支持中途退出恢复。
      return { currentStep: clampStepIndex(nextStep), profile: safeProfile, interests: safeInterests, followedIds };
    },

    async toggleFollow(accountId, currentlyFollowing, stateSnapshot) {
      const nextFollowing = !currentlyFollowing;
      if (isTest) {
        const current = Array.isArray(stateSnapshot?.followedIds) ? stateSnapshot.followedIds : [];
        const followedIds = nextFollowing
          ? [...new Set([...current, accountId])]
          : current.filter(id => id !== accountId);
        mock.updateTestState({ followedIds });
        return { following: nextFollowing, followedIds };
      }
      // 正式模式预留：复用 square.setFollow(accountId, nextFollowing)。
      return { following: nextFollowing, followedIds: stateSnapshot?.followedIds || [] };
    },

    async completeOnboarding({ profile, interests, followedIds }) {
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
      // 正式模式预留：提交服务端完成入驻标记、预热首页数据并进入首页。
      return { destination: 'home' };
    },
  };
}

module.exports = { createOnboardingAdapter };
