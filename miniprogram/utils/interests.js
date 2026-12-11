// 萃 Cui 统一兴趣标签体系：新用户入驻与后续内容偏好、推荐算法共用此单一数据源。
const INTEREST_GROUPS = [
  {
    id: 'campus',
    title: '校园生活',
    items: [
      { id: 'campus_daily', emoji: '🏫', label: '校园日常' },
      { id: 'study_exchange', emoji: '📚', label: '学习交流' },
      { id: 'postgrad', emoji: '🎓', label: '考研升学' },
      { id: 'study_abroad', emoji: '🌏', label: '留学' },
      { id: 'internship_career', emoji: '💼', label: '实习就业' },
      { id: 'clubs', emoji: '🎉', label: '社团活动' },
    ],
  },
  {
    id: 'hobbies',
    title: '兴趣爱好',
    items: [
      { id: 'gaming', emoji: '🎮', label: '游戏' },
      { id: 'music', emoji: '🎵', label: '音乐' },
      { id: 'photography', emoji: '📷', label: '摄影' },
      { id: 'movies_tv', emoji: '🎬', label: '影视' },
      { id: 'drawing', emoji: '🎨', label: '绘画' },
      { id: 'tech_digital', emoji: '💻', label: '数码科技' },
      { id: 'reading', emoji: '📖', label: '阅读' },
      { id: 'sports', emoji: '🏀', label: '运动' },
      { id: 'travel', emoji: '✈️', label: '旅行' },
      { id: 'food', emoji: '🍜', label: '美食' },
      { id: 'pets', emoji: '🐱', label: '宠物' },
      { id: 'anime', emoji: '🎏', label: '动漫' },
    ],
  },
  {
    id: 'social',
    title: '社交与生活',
    items: [
      { id: 'making_friends', emoji: '👋', label: '交友' },
      { id: 'relationships', emoji: '💬', label: '情感交流' },
      { id: 'secondhand', emoji: '🛍️', label: '二手交易' },
      { id: 'campus_help', emoji: '🤝', label: '校园互助' },
      { id: 'fashion', emoji: '👗', label: '穿搭' },
      { id: 'life_sharing', emoji: '✨', label: '生活分享' },
    ],
  },
  {
    id: 'growth',
    title: '自我成长',
    items: [
      { id: 'self_discipline', emoji: '🌱', label: '自律打卡' },
      { id: 'personal_growth', emoji: '🧠', label: '心理成长' },
      { id: 'language_learning', emoji: '🗣️', label: '语言学习' },
      { id: 'personal_finance', emoji: '💰', label: '理财知识' },
      { id: 'skill_building', emoji: '🛠️', label: '技能提升' },
      { id: 'time_management', emoji: '⌛', label: '时间管理' },
      { id: 'entrepreneurship', emoji: '💡', label: '创新创业' },
      { id: 'life_planning', emoji: '🎯', label: '人生规划' },
      { id: 'popular_science', emoji: '🔬', label: '知识科普' },
    ],
  },
  {
    id: 'news',
    title: '热点与资讯',
    items: [
      { id: 'current_events', emoji: '🔥', label: '时事热点' },
      { id: 'international_news', emoji: '🌐', label: '国际新闻' },
      { id: 'social_issues', emoji: '📰', label: '社会话题' },
      { id: 'artificial_intelligence', emoji: '🤖', label: '人工智能' },
      { id: 'emerging_tech', emoji: '🚀', label: '科技前沿' },
      { id: 'entertainment_news', emoji: '🌟', label: '娱乐资讯' },
      { id: 'sports_events', emoji: '🏆', label: '体育赛事' },
      { id: 'business_news', emoji: '📈', label: '商业财经' },
      { id: 'campus_news', emoji: '🏫', label: '校园资讯' },
    ],
  },
];

const ALL_INTERESTS = INTEREST_GROUPS.flatMap(group =>
  group.items.map(item => ({ ...item, groupId: group.id, groupTitle: group.title })),
);

const INTEREST_MAP = new Map(ALL_INTERESTS.map(item => [item.id, item]));
const MIN_INTEREST_COUNT = 3;
const MAX_INTEREST_COUNT = 8;
const INTEREST_REQUIRED_MESSAGE = '请至少选择 3 个';
const INTEREST_LIMIT_MESSAGE = '最多选择 8 个';

function normalizeInterestIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const result = [];
  for (const id of ids) {
    if (typeof id === 'string' && INTEREST_MAP.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function describeInterests(ids) {
  return normalizeInterestIds(ids).map(id => INTEREST_MAP.get(id));
}

function interestSelectionError(count) {
  if (count < MIN_INTEREST_COUNT) return INTEREST_REQUIRED_MESSAGE;
  return count > MAX_INTEREST_COUNT ? INTEREST_LIMIT_MESSAGE : '';
}

function interestPreferencesKey(userId) {
  return 'cui.onboarding.preferences.v1.' + userId;
}

function readInterestPreferences(userId) {
  if (!userId) return {};
  try { return wx.getStorageSync(interestPreferencesKey(userId)) || {}; } catch (_) { return {}; }
}

function profileInterestIds(user, preferences) {
  return normalizeInterestIds(user?.interests ?? (preferences || readInterestPreferences(user?._id)).interests);
}

module.exports = {
  INTEREST_GROUPS,
  ALL_INTERESTS,
  normalizeInterestIds,
  describeInterests,
  MAX_INTEREST_COUNT,
  INTEREST_LIMIT_MESSAGE,
  interestSelectionError,
  interestPreferencesKey,
  readInterestPreferences,
  profileInterestIds,
};
