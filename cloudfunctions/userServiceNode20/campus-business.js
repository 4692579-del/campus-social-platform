const types = {
  'lost-found': ['lost', 'found'],
  'missed-connections': ['confession', 'looking'],
};

const rules = {
  help: [['pending', '待解决'], ['resolved', '已解决'], ['closed', '已关闭']],
  lost: [['searching', '寻找中'], ['recovered', '已找回'], ['closed', '已关闭']],
  found: [['unclaimed', '待认领'], ['claimed', '已认领'], ['closed', '已关闭']],
  events: [['ongoing', '活动未结束'], ['ended', '活动已结束'], ['cancelled', '活动已取消']],
  partners: [['recruiting', '招募中'], ['matched', '已找到搭子'], ['stopped', '已停止招募']],
  looking: [['looking', '寻人中'], ['matched', '已找到'], ['ended', '已结束寻人']],
  confession: [['looking', '等待回应'], ['matched', '已收到回应'], ['ended', '已结束']],
};

function invalid(message) { throw Object.assign(new Error(message), { code: 'INVALID_CAMPUS_STATUS' }); }

function needsSetup(row) {
  return row.scope === 'campus' && !row.repostPostId && row.campusSection === 'events' && !hasSchedule(row);
}

function hasSchedule({ campusStartsAt: startsAt, campusEndsAt: endsAt }) {
  return Number.isSafeInteger(startsAt) && Number.isSafeInteger(endsAt) && startsAt > 0 && endsAt > startsAt;
}

function publicationBusiness(section, input, repost) {
  if (repost) {
    if (input !== undefined) invalid('转发动态不支持设置业务状态');
    return {};
  }
  if (Object.hasOwn(types, section) && input !== undefined) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !types[section].includes(input.type) || Object.keys(input).some(key => key !== 'type')) invalid('请选择发布类型');
    return { campusBusinessType: input.type };
  }
  if (section === 'events') {
    const { startsAt, endsAt } = input || {};
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) || startsAt <= 0 || endsAt <= startsAt || endsAt > 8640000000000000 ||
      Object.keys(input).some(key => !['startsAt', 'endsAt'].includes(key))) invalid('请选择有效的活动起止时间');
    return { campusStartsAt: startsAt, campusEndsAt: endsAt };
  }
  if (input !== undefined) invalid('该分类无需填写额外信息');
  return {};
}

function presentation(row, now = Date.now()) {
  if (row.scope !== 'campus' || row.repostPostId) return undefined;
  const { campusSection, campusBusinessType: type, campusStartsAt: startsAt, campusEndsAt: endsAt } = row;
  const kind = campusSection === 'lost-found' ? (type === 'found' ? 'found' : 'lost') :
    campusSection === 'missed-connections' ? (type === 'confession' ? 'confession' : 'looking') : campusSection;
  if (!Object.hasOwn(rules, kind)) return undefined;
  const [active, complete, legacyComplete] = rules[kind];
  const choices = [active, complete].map(([key, label], index) => ({ key, label, tone: index ? 'gray' : 'blue' }));
  const status = row.campusBusinessStatus;
  const scheduled = kind === 'events' && hasSchedule(row);
  const automatic = kind === 'events' && !status;
  const completed = status === complete[0] || status === legacyComplete[0] || automatic && scheduled && now >= endsAt;
  let current = status === legacyComplete[0] ? { ...choices[1], label: legacyComplete[1] } : choices[Number(completed)];
  if (kind === 'events' && !completed) {
    current = { ...current, label: scheduled ? (now < startsAt ? '即将开始' : '进行中') : '活动未结束' };
  }
  return { kind, current, choices, version: row.campusBusinessVersion || 0,
    ...(scheduled ? { startsAt, endsAt, automatic } : {}) };
}

function statePatch(row, key, version, now = Date.now()) {
  const business = presentation(row, now);
  if (!business?.choices.some(choice => choice.key === key)) invalid('当前不能切换到此状态');
  if (business.current.key === key) return null;
  if (version !== business.version) invalid('状态已更新，请重新打开菜单');
  return { campusBusinessStatus: key, campusBusinessVersion: version + 1 };
}

module.exports = { publicationBusiness, presentation, statePatch, needsSetup };
