const INTEREST_IDS = new Set([
  'campus_daily', 'study_exchange', 'postgrad', 'study_abroad', 'internship_career', 'clubs',
  'gaming', 'music', 'photography', 'movies_tv', 'drawing', 'tech_digital', 'reading', 'sports', 'travel', 'food', 'pets', 'anime',
  'making_friends', 'relationships', 'secondhand', 'campus_help', 'fashion', 'life_sharing',
  'self_discipline', 'personal_growth', 'language_learning', 'personal_finance', 'skill_building', 'time_management', 'entrepreneurship', 'life_planning', 'popular_science',
  'current_events', 'international_news', 'social_issues', 'artificial_intelligence', 'emerging_tech', 'entertainment_news', 'sports_events', 'business_news', 'campus_news',
]);
const MIN_INTEREST_COUNT = 3;
const MAX_INTEREST_COUNT = 8;

function profileInterests(user) {
  if (!Array.isArray(user.interests)) return {};
  return { interests: [...new Set(user.interests.filter(id => INTEREST_IDS.has(id)))].slice(0, MAX_INTEREST_COUNT) };
}

function validateInterests(value) {
  if (!Array.isArray(value) || value.length < MIN_INTEREST_COUNT || value.length > MAX_INTEREST_COUNT ||
      new Set(value).size !== value.length || !Array.from(value).every(id => INTEREST_IDS.has(id))) return null;
  return value;
}

module.exports = { profileInterests, validateInterests };
