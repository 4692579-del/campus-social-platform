const { normalizeInterestIds, describeInterests } = require('../utils/interests');
const { RECOMMENDED_ACCOUNTS, describeRecommendationMatch } = require('../utils/onboarding-recommendations');
const { normalizeGender, genderLabel, clampStepIndex, getStepMeta, WELCOME_STEP_INDEX } = require('../utils/onboarding-profile');

// 独立的入驻测试存储键，与真实会话（campus.session.v1）完全隔离，绝不读写任何真实业务数据。
const TEST_STORAGE_KEY = 'cui.onboarding.test.v1';

const DEFAULT_AVATAR = '/images/avatar.png';

const PREVIEW_PROFILES = {
  '10000001': {
    nickname: 'Cui·萃',
    avatar: 'cloud://campus-social-dev-d3dmcsfefdcae4.6361-campus-social-dev-d3dmcsfefdcae4-1531135264/avatars/u_371810f5f16dc798e9c85f636e991818/1795958073926-bo8mu88i.png',
    bio: '荟萃于此，不止于此',
    schoolName: '萃 Cui 官方',
    sameSchool: false,
    officialVerified: true,
    isVerified: false,
  },
  '19090448': {
    nickname: 'Cui安全中心',
    avatar: 'cloud://campus-social-dev-d3dmcsfefdcae4.6361-campus-social-dev-d3dmcsfefdcae4-1531135264/avatars/u_862c66bfb80cef71e09698d889c7eeb1/1795957979620-p871icvo.png',
    bio: '这里是Cui的安全中心官方账号',
    schoolName: '萃 Cui 官方',
    sameSchool: false,
    officialVerified: true,
    isVerified: false,
  },
  '58732480': {
    nickname: '萃小管',
    avatar: 'cloud://campus-social-dev-d3dmcsfefdcae4.6361-campus-social-dev-d3dmcsfefdcae4-1531135264/avatars/u_83a6c615e460d79e5899a266a6909a29/1795958037711-o6ct1w2a.png',
    bio: '我是Cui的社区管理员',
    schoolName: '萃 Cui 官方',
    sameSchool: false,
    officialVerified: true,
    isVerified: false,
  },
  '45214114': {
    nickname: 'Cui的小跟班',
    avatar: 'cloud://campus-social-dev-d3dmcsfefdcae4.6361-campus-social-dev-d3dmcsfefdcae4-1531135264/avatars/u_9643886f964b14c0514a839761e2e11a/1795271154695-flqrt3lv.jpg',
    bio: '我只是个萃迷',
    schoolName: '萃 Cui 官方',
    sameSchool: false,
    officialVerified: true,
    isVerified: false,
  },
};

const MOCK_RECOMMENDED_USERS = RECOMMENDED_ACCOUNTS.map(account => ({ ...account, ...PREVIEW_PROFILES[account.accountId] }));

const MOCK_USER_IDS = new Set(MOCK_RECOMMENDED_USERS.map(user => user.accountId));

function defaultTestState() {
  return {
    version: 1,
    currentStep: WELCOME_STEP_INDEX,
    completed: false,
    completedAt: 0,
    updatedAt: 0,
    profile: {
      avatar: DEFAULT_AVATAR,
      nickname: '',
      gender: '',
    },
    interests: [],
    followedIds: [],
  };
}

function normalizeFollowedIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (typeof id === 'string' && MOCK_USER_IDS.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function sanitizeState(raw) {
  const base = defaultTestState();
  if (!raw || typeof raw !== 'object') return base;
  const profile = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};
  return {
    version: 1,
    currentStep: clampStepIndex(raw.currentStep),
    completed: Boolean(raw.completed),
    completedAt: Number.isFinite(raw.completedAt) ? raw.completedAt : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    profile: {
      avatar: typeof profile.avatar === 'string' && profile.avatar.trim() ? profile.avatar : DEFAULT_AVATAR,
      nickname: typeof profile.nickname === 'string' ? profile.nickname : '',
      gender: normalizeGender(profile.gender),
    },
    interests: normalizeInterestIds(raw.interests),
    followedIds: normalizeFollowedIds(raw.followedIds),
  };
}

function readTestState() {
  try {
    const saved = typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function'
      ? wx.getStorageSync(TEST_STORAGE_KEY)
      : null;
    return sanitizeState(saved);
  } catch (error) {
    return defaultTestState();
  }
}

function writeTestState(next) {
  const clean = sanitizeState({ ...next, updatedAt: Date.now() });
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(TEST_STORAGE_KEY, clean);
    }
  } catch (error) { /* 本地存储异常不影响当次内存体验。 */ }
  return clean;
}

function updateTestState(patch) {
  const current = readTestState();
  const merged = {
    ...current,
    ...patch,
    profile: patch && patch.profile
      ? { ...current.profile, ...patch.profile }
      : current.profile,
  };
  return writeTestState(merged);
}

function resetTestState() {
  const fresh = defaultTestState();
  try {
    if (typeof wx !== 'undefined' && typeof wx.removeStorageSync === 'function') {
      wx.removeStorageSync(TEST_STORAGE_KEY);
    }
  } catch (error) { /* 忽略清理异常。 */ }
  return fresh;
}

function seedFromRealUser(realUser) {
  const nickname = typeof realUser?.nickname === 'string' && realUser.nickname.trim() && realUser.nickname.trim() !== '校园新同学'
    ? realUser.nickname.trim()
    : '林清晏';
  const avatar = typeof realUser?.avatarFileID === 'string' && realUser.avatarFileID.trim()
    ? realUser.avatarFileID.trim()
    : DEFAULT_AVATAR;
  return { nickname, avatar };
}

// 完整体验：每次默认从开场引导重新开始，使用隔离的初始测试态，预填默认头像（或当前账号展示头像的只读拷贝）。
function startFullTestFlow(realUser = null) {
  const seed = seedFromRealUser(realUser);
  return writeTestState({
    ...defaultTestState(),
    currentStep: WELCOME_STEP_INDEX,
    completed: false,
    completedAt: 0,
    profile: {
      avatar: seed.avatar,
      nickname: '',
      gender: '',
    },
    interests: [],
    followedIds: [],
  });
}

// 单独预览任意步骤时，自动补齐前置步骤所需的模拟数据（若当前测试态已有数据则优先保留）。
function preparePreviewState(stepIndex, realUser = null) {
  const target = clampStepIndex(stepIndex);
  const current = readTestState();
  const seed = seedFromRealUser(realUser);
  const next = {
    ...current,
    currentStep: target,
    profile: { ...current.profile },
    interests: [...current.interests],
    followedIds: [...current.followedIds],
  };

  if (!next.profile.avatar) next.profile.avatar = seed.avatar;

  if (target >= 1 && !next.profile.nickname.trim()) {
    next.profile.nickname = seed.nickname;
  }
  if (target >= 1 && !next.profile.gender) {
    next.profile.gender = 'secret';
  }
  if (target >= 2 && next.interests.length === 0) {
    next.interests = ['campus_daily', 'photography', 'music', 'tech_digital'];
  }
  if (target >= 3 && next.followedIds.length === 0) {
    next.followedIds = ['10000001', '19090448', '58732480'];
  }

  return writeTestState(next);
}

// 保持四个官方账号的固定顺序展示，同时按用户所选兴趣高亮共同兴趣标签。
function buildMockRecommendations(selectedInterests = [], followedIds = [], profileOverrides = null) {
  const followedSet = new Set(normalizeFollowedIds(followedIds));

  return MOCK_RECOMMENDED_USERS.map(user => {
    const live = profileOverrides && profileOverrides[user.accountId];
    return {
      ...user,
      nickname: (live && live.nickname) || user.nickname,
      avatar: (live && live.avatarFileID) || user.avatar,
      bio: (live && live.bio) || user.bio,
      officialVerified: true,
      followed: followedSet.has(user.accountId),
      ...describeRecommendationMatch(user.accountId, selectedInterests),
    };
  });
}

function summarizeTestState(state = readTestState()) {
  const stepMeta = getStepMeta(state.currentStep);
  const interests = describeInterests(state.interests);
  const progressLabel = stepMeta.index < 0
    ? `进行中 · ${stepMeta.title}`
    : `进行中 · 第 ${stepMeta.index + 1} 步（${stepMeta.title}）`;
  return {
    stepIndex: stepMeta.index,
    stepTitle: stepMeta.title,
    completed: state.completed,
    statusLabel: state.completed ? '已完成入驻' : state.updatedAt ? progressLabel : '未开始',
    nickname: state.profile.nickname || '未填写',
    avatar: state.profile.avatar || DEFAULT_AVATAR,
    genderText: genderLabel(state.profile.gender),
    interestCount: interests.length,
    interestPreview: interests.length ? interests.slice(0, 4).map(item => `${item.emoji}${item.label}`).join('、') + (interests.length > 4 ? ` 等 ${interests.length} 项` : '') : '未选择',
    followedCount: state.followedIds.length,
  };
}

module.exports = {
  TEST_STORAGE_KEY,
  DEFAULT_AVATAR,
  MOCK_RECOMMENDED_USERS,
  defaultTestState,
  readTestState,
  writeTestState,
  updateTestState,
  resetTestState,
  startFullTestFlow,
  preparePreviewState,
  buildMockRecommendations,
  summarizeTestState,
};
