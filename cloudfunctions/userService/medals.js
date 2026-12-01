const { edgeId } = require('./square-follows');
const { joinDateFields } = require('./profile-join-date');

const MEDAL_IDS = [
  '01', '02', '03', '04', '05', '06', '07', '08', '09',
  '10', '11', '12', '13', '14', '15', '16', '17', '18',
];
const MEDAL_SET = new Set(MEDAL_IDS);
const MAX_EQUIPPED = 3;
const MEDAL_ACTIONS = ['getMedals', 'setEquippedMedals'];
const MEDAL_CODES = ['INVALID_MEDALS', 'MEDAL_LIMIT', 'MEDAL_LOCKED', 'PROFILE_NOT_FOUND'];

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function sanitizeEquippedMedals(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const id of raw) {
    if (typeof id === 'string' && MEDAL_SET.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_EQUIPPED) break;
    }
  }
  return out;
}

function parseDateMs(value) {
  const raw = value && typeof value === 'object' && '$date' in value ? value.$date : value;
  if (raw === null || raw === undefined || raw === '') return NaN;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

function isStudentVerified(user) {
  if (!user) return false;
  if (user.certificationStatus === 'approved') return true;
  return user.role === 'student' && typeof user.schoolId === 'string' && Boolean(user.schoolId.trim());
}

async function countMutualFollows(db, owner) {
  if (!owner || !owner.accountId) return 0;
  const following = Number(owner.followingCount) || 0;
  const followers = Number(owner.followerCount) || 0;
  if (following < 10 || followers < 10) return 0;

  const follows = db.collection('user_follows');
  const outgoing = (await follows.where({ followerId: owner._id, active: true }).limit(100).get()).data || [];
  if (outgoing.length < 10) return 0;

  const reverseIds = outgoing
    .filter(row => row && row.targetId && row.blocked !== true)
    .map(row => edgeId(row.targetId, owner.accountId));

  let mutual = 0;
  for (let start = 0; start < reverseIds.length; start += 20) {
    const batch = reverseIds.slice(start, start + 20);
    const res = await follows.where({ _id: db.command.in(batch), active: true }).limit(20).get();
    const rows = (res && res.data) || [];
    for (const row of rows) {
      if (row && row.active === true && row.blocked !== true) {
        mutual++;
        if (mutual >= 10) return mutual;
      }
    }
  }
  return mutual;
}

async function evaluateUnlockedMedals(db, owner) {
  const unlocked = new Set();
  if (!owner || !owner._id) return [];

  // 01 初遇萃: 首次注册
  unlocked.add('01');

  // 02 校园之星: 完成学校认证
  if (isStudentVerified(owner)) unlocked.add('02');

  // 09 一周年: 加入萃满一年
  const joined = joinDateFields(owner);
  const joinedMs = parseDateMs(joined.joinedAt || owner.createdAt);
  if (Number.isFinite(joinedMs) && (Date.now() - joinedMs) >= 365 * 24 * 60 * 60 * 1000) {
    unlocked.add('09');
  }

  // 11 人气之星: 累计获得100位粉丝
  if ((Number(owner.followerCount) || 0) >= 100) {
    unlocked.add('11');
  }

  const posts = db.collection('square_posts');
  const replies = db.collection('square_replies');
  const postFilter = { scope: 'square', status: 'published', authorId: owner._id };

  const [postAggRes, replyCountRes, mutualCount] = await Promise.all([
    posts.aggregate()
      .match(postFilter)
      .group({
        _id: null,
        postCount: db.command.aggregate.sum(1),
        totalLikes: db.command.aggregate.sum('$likeCount'),
        maxLikes: db.command.aggregate.max('$likeCount'),
      })
      .end()
      .catch(() => ({ list: [] })),
    replies.where({ authorId: owner._id, status: 'published' }).count().catch(() => ({ total: 0 })),
    countMutualFollows(db, owner).catch(() => 0),
  ]);

  const agg = (postAggRes && postAggRes.list && postAggRes.list[0]) || {};
  const postCount = Number(agg.postCount) || 0;
  const totalLikes = Math.max(0, Number(agg.totalLikes) || 0);
  const maxLikes = Math.max(0, Number(agg.maxLikes) || 0);
  const replyCount = Number(replyCountRes && replyCountRes.total) || 0;

  // 03 妙语连珠: 累计评论100次
  if (replyCount >= 100) unlocked.add('03');

  // 04 万众瞩目: 累计获赞1000次
  if (totalLikes >= 1000) unlocked.add('04');

  // 10 初露锋芒: 发布第一条动态
  if (postCount >= 1) unlocked.add('10');

  // 12 志趣相投: 与10位用户互相关注
  if (mutualCount >= 10) unlocked.add('12');

  // 13 灵感无限: 累计发布100条动态
  if (postCount >= 100) unlocked.add('13');

  // 14 火遍校园: 单条动态获得500赞
  if (maxLikes >= 500) unlocked.add('14');

  // 05/06/07/08(加入荟萃计划)/15/16/17 对应业务尚未接通，暂保持未解锁状态

  // 18 萃不可挡: 累计解锁15枚其他勋章
  if (unlocked.size >= 15) unlocked.add('18');

  return MEDAL_IDS.filter(id => unlocked.has(id));
}

function createMedalService(db, { accountIds, checkAccount, publicProfile }) {
  const users = db.collection('users');

  async function resolveOwner(accountId, viewer) {
    if (!accountId || accountId === viewer.accountId) return viewer;
    if (!/^[1-9][0-9]{7}$/.test(accountId)) fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    const found = await accountIds.find(accountId);
    if (!found || !found._id) fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    const owner = (await users.doc(found._id).get()).data;
    if (!owner || owner.status !== 'active' || owner.accountId !== accountId || !['user', 'student', 'admin'].includes(owner.role)) {
      fail('PROFILE_NOT_FOUND', '该用户不存在或暂不可查看');
    }
    return owner;
  }

  return async function handleMedals(action, event, viewer) {
    checkAccount(viewer);
    if (action === 'getMedals') {
      const owner = await resolveOwner(event && event.accountId, viewer);
      const unlockedIds = await evaluateUnlockedMedals(db, owner);
      const unlockedSet = new Set(unlockedIds);
      const equippedIds = sanitizeEquippedMedals(owner.equippedMedals).filter(id => unlockedSet.has(id));
      return {
        accountId: owner.accountId || '',
        unlockedIds,
        equippedIds,
      };
    }

    if (action === 'setEquippedMedals') {
      const rawIds = event && event.medalIds;
      if (!Array.isArray(rawIds)) fail('INVALID_MEDALS', '佩戴勋章参数不正确');
      const unique = [];
      const seen = new Set();
      for (const id of rawIds) {
        if (typeof id !== 'string' || !MEDAL_SET.has(id)) fail('INVALID_MEDALS', '存在无效的勋章编号');
        if (!seen.has(id)) {
          seen.add(id);
          unique.push(id);
        }
      }
      if (unique.length > MAX_EQUIPPED) fail('MEDAL_LIMIT', `最多只能佩戴 ${MAX_EQUIPPED} 枚勋章`);

      const unlockedIds = await evaluateUnlockedMedals(db, viewer);
      const unlockedSet = new Set(unlockedIds);
      for (const id of unique) {
        if (!unlockedSet.has(id)) fail('MEDAL_LOCKED', '暂未获得该勋章，无法佩戴');
      }

      let updatedUser = null;
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('users').doc(viewer._id);
        const latest = (await ref.get()).data;
        checkAccount(latest);
        await ref.update({
          data: {
            equippedMedals: unique,
            updatedAt: db.serverDate(),
          },
        });
        updatedUser = { ...latest, equippedMedals: unique };
      });

      return {
        accountId: viewer.accountId || '',
        unlockedIds,
        equippedIds: unique,
        user: publicProfile(updatedUser),
      };
    }

    fail('INVALID_ACTION', '不支持此操作');
  };
}

module.exports = {
  MEDAL_IDS,
  MEDAL_ACTIONS,
  MEDAL_CODES,
  sanitizeEquippedMedals,
  createMedalService,
};
