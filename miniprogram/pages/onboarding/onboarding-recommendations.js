const { describeInterests, normalizeInterestIds } = require('../../utils/interests');

// 引导中预设的推荐主题和账号说明，按公开账号 ID 匹配。
const RECOMMENDED_ACCOUNTS = [
  {
    accountId: '10000001',
    fallbackReason: 'Cui 官方账号',
    interests: [
      'campus_daily', 'clubs', 'life_sharing', 'campus_help',
      'entrepreneurship', 'life_planning', 'current_events', 'international_news', 'campus_news',
    ],
  },
  {
    accountId: '19090448',
    fallbackReason: 'Cui 安全官方账号',
    interests: [
      'campus_help', 'study_exchange', 'campus_daily',
      'personal_finance', 'social_issues', 'emerging_tech', 'business_news',
    ],
  },
  {
    accountId: '58732480',
    fallbackReason: 'Cui 社区官方管理员',
    interests: [
      'campus_daily', 'clubs', 'making_friends', 'campus_help',
      'self_discipline', 'personal_growth', 'language_learning', 'skill_building',
      'time_management', 'popular_science', 'artificial_intelligence',
    ],
  },
  {
    accountId: '45214114',
    fallbackReason: 'Cui 官方互动账号',
    interests: [
      'life_sharing', 'photography', 'music', 'gaming', 'food', 'anime',
      'entertainment_news', 'sports_events',
    ],
  },
];

function describeRecommendationMatch(accountId, selectedInterests) {
  const account = RECOMMENDED_ACCOUNTS.find(item => item.accountId === accountId);
  if (!account) return null;
  const selected = new Set(normalizeInterestIds(selectedInterests));
  const shared = describeInterests(account.interests.filter(id => selected.has(id)));
  return {
    sharedCount: shared.length,
    matchTag: shared.length ? `共同兴趣 · ${shared.map(item => item.label).join(' · ')}` : account.fallbackReason,
  };
}

module.exports = { RECOMMENDED_ACCOUNTS, describeRecommendationMatch };
