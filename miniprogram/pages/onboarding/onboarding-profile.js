const DEFAULT_AVATAR = '/images/avatar.png';
const NICKNAME_MAX_LENGTH = 20;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

const GENDER_OPTIONS = [
  { key: 'male', label: '男生' },
  { key: 'female', label: '女生' },
  { key: 'secret', label: '不透露' },
];

const GENDER_KEYS = new Set(GENDER_OPTIONS.map(item => item.key));
const GENDER_REQUIRED_MESSAGE = '请选择性别';
const MIN_INTEREST_COUNT = 3;
const INTEREST_REQUIRED_MESSAGE = '请至少选择 3 个';

const WELCOME_STEP_INDEX = -1;

const ONBOARDING_STEPS = [
  { index: 0, key: 'profile', title: '个人资料' },
  { index: 1, key: 'interests', title: '兴趣选择' },
  { index: 2, key: 'recommendations', title: '推荐关注' },
  { index: 3, key: 'complete', title: '完成入驻' },
];

function countCodePoints(text) {
  return Array.from(typeof text === 'string' ? text : '').length;
}

// 复用项目服务端 userService 的昵称校验规则：去首尾空白后 1—20 个 Unicode 码点，不含控制字符。
function validateNickname(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const length = countCodePoints(value);
  if (!value) return { ok: false, value: '', length: 0, message: '请输入 1—20 个字的昵称' };
  if (length > NICKNAME_MAX_LENGTH) return { ok: false, value, length, message: '昵称最多 20 个字' };
  if (CONTROL_CHAR_PATTERN.test(value)) return { ok: false, value, length, message: '昵称不能包含换行或控制字符' };
  return { ok: true, value, length, message: '' };
}

function normalizeGender(value) {
  return typeof value === 'string' && GENDER_KEYS.has(value) ? value : '';
}

module.exports = {
  DEFAULT_AVATAR,
  NICKNAME_MAX_LENGTH,
  GENDER_OPTIONS,
  GENDER_REQUIRED_MESSAGE,
  MIN_INTEREST_COUNT,
  INTEREST_REQUIRED_MESSAGE,
  WELCOME_STEP_INDEX,
  ONBOARDING_STEPS,
  countCodePoints,
  validateNickname,
  normalizeGender,
};
