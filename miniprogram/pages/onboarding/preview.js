const users = require('../../services/user');
const { DEFAULT_AVATAR, ONBOARDING_STEPS, WELCOME_STEP_INDEX } = require('./onboarding-profile');
const { interestSelectionError } = require('../../utils/interests');

// Keep temporary avatar paths and selections in memory, scoped to the current session.
let draft;
function resetPreview() {
  draft = null;
}

function readPreview() {
  if (draft && draft.version !== users.getSessionVersion()) resetPreview();
  return draft;
}

const suggestions = [
  ['小满', '记录校园日常和社团生活'],
  ['阿禾', '一起分享学习心得'],
  ['远山', '喜欢徒步和拍照'],
  ['橙子', '收集好听的歌'],
];

function createPreviewAdapter(rawStep) {
  const full = rawStep === 'full';
  const step = full ? WELCOME_STEP_INDEX : Number(rawStep);
  if (!full && String(step) !== rawStep) return null;
  if (step !== WELCOME_STEP_INDEX && !ONBOARDING_STEPS.some(item => item.index === step)) return null;
  const version = users.getSessionVersion();
  const saved = full ? null : readPreview();
  const interests = saved?.interests || [];
  const followed = saved?.followedIds || [];
  const isCurrent = () => users.getSessionVersion() === version;
  return {
    isCurrent,
    cancel() {},
    async loadInitialState() {
      return {
        step,
        profile: {
          avatar: saved?.avatar || DEFAULT_AVATAR,
          nickname: saved?.nickname || (step > 0 ? '测试同学' : ''),
          gender: saved?.gender || (step > 0 ? 'secret' : ''),
        },
        interests: step >= 2 && interestSelectionError(interests.length)
          ? ['campus_daily', 'photography', 'music'] : interests.slice(),
      };
    },
    async loadRecommendations() {
      return suggestions.map(([nickname, bio], index) => ({
        accountId: 'preview' + index, nickname, bio, avatar: DEFAULT_AVATAR, matchTag: '模拟账号',
        followed: step === 3 && followed.length < 2 ? index < 2 : followed.includes('preview' + index),
      }));
    },
    save({ step, nickname, gender, avatar, selectedInterests, followedIds }) {
      if (!isCurrent()) return;
      draft = { version, step, nickname, gender, avatar, interests: selectedInterests.slice(), followedIds: followedIds.slice() };
    },
  };
}

module.exports = { createPreviewAdapter, readPreview, resetPreview };
