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
const WELCOME_STEP = { index: WELCOME_STEP_INDEX, key: 'welcome', title: '开场引导' };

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

function genderLabel(value) {
  const found = GENDER_OPTIONS.find(item => item.key === value);
  return found ? found.label : '未填写';
}

function clampStepIndex(value) {
  if (value === '' || value === null || value === undefined) return WELCOME_STEP_INDEX;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < WELCOME_STEP_INDEX) return WELCOME_STEP_INDEX;
  if (parsed >= ONBOARDING_STEPS.length) return ONBOARDING_STEPS.length - 1;
  return parsed;
}

function stepIndexFromKey(keyOrIndex) {
  if (keyOrIndex === '' || keyOrIndex === null || keyOrIndex === undefined) {
    return WELCOME_STEP_INDEX;
  }
  if (typeof keyOrIndex === 'number' || /^-?\d+$/.test(String(keyOrIndex))) {
    return clampStepIndex(keyOrIndex);
  }
  if (keyOrIndex === WELCOME_STEP.key) return WELCOME_STEP_INDEX;
  const found = ONBOARDING_STEPS.find(step => step.key === keyOrIndex);
  return found ? found.index : WELCOME_STEP_INDEX;
}

function getStepMeta(stepIndex) {
  const clamped = clampStepIndex(stepIndex);
  if (clamped === WELCOME_STEP_INDEX) return WELCOME_STEP;
  return ONBOARDING_STEPS[clamped] || ONBOARDING_STEPS[0];
}

// 正式发布版（release）自动关闭开发者工具及入驻测试入口。
function isDeveloperToolsEnabled(runtime = typeof wx !== 'undefined' ? wx : null) {
  try {
    const envVersion = runtime?.getAccountInfoSync?.()?.miniProgram?.envVersion;
    if (envVersion === 'release') return false;
    return true;
  } catch (error) {
    return true;
  }
}

module.exports = {
  NICKNAME_MAX_LENGTH,
  GENDER_OPTIONS,
  GENDER_REQUIRED_MESSAGE,
  MIN_INTEREST_COUNT,
  INTEREST_REQUIRED_MESSAGE,
  WELCOME_STEP_INDEX,
  WELCOME_STEP,
  ONBOARDING_STEPS,
  countCodePoints,
  validateNickname,
  normalizeGender,
  genderLabel,
  clampStepIndex,
  stepIndexFromKey,
  getStepMeta,
  isDeveloperToolsEnabled,
};
