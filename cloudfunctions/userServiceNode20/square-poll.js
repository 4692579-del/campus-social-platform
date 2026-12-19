const crypto = require('crypto');

const POLL_ACTIONS = ['voteSquarePoll', 'listSquarePollNotifications', 'markSquarePollNotificationsRead'];
const POLL_CODES = ['INVALID_POLL', 'POLL_EXPIRED', 'POLL_ALREADY_VOTED', 'POLL_AUTHOR_FORBIDDEN', 'POLL_NOT_FOUND'];

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;
const MAX_OPTION_LENGTH = 25;
const MIN_DURATION_MINUTES = 5;
const MAX_DURATION_MINUTES = 7 * 24 * 60;

const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function voteDocId(postId, userId) {
  return hash(`${postId}:${userId}:poll_vote`);
}

function validatePollInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('INVALID_POLL', '投票参数不正确');
  }
  if (Object.keys(raw).some(key => !['options', 'durationMinutes'].includes(key))) {
    fail('INVALID_POLL', '投票参数不正确');
  }
  if (!Array.isArray(raw.options) || raw.options.length < MIN_OPTIONS || raw.options.length > MAX_OPTIONS) {
    fail('INVALID_POLL', `投票需要 ${MIN_OPTIONS}—${MAX_OPTIONS} 个选项`);
  }
  const options = [];
  const seen = new Set();
  for (const item of raw.options) {
    if (typeof item !== 'string') fail('INVALID_POLL', '投票选项格式不正确');
    const text = item.replace(/[\r\n]+/g, ' ').trim();
    if (!text) fail('INVALID_POLL', '投票选项不能为空');
    if (Array.from(text).length > MAX_OPTION_LENGTH) {
      fail('INVALID_POLL', `每个投票选项最多 ${MAX_OPTION_LENGTH} 个字`);
    }
    if (/[\u0000-\u001f\u007f]/.test(text)) {
      fail('INVALID_POLL', '投票选项包含不支持的字符');
    }
    const key = text.toLowerCase();
    if (seen.has(key)) fail('INVALID_POLL', '投票选项不能重复');
    seen.add(key);
    options.push(text);
  }
  const durationMinutes = raw.durationMinutes;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < MIN_DURATION_MINUTES || durationMinutes > MAX_DURATION_MINUTES) {
    fail('INVALID_POLL', '投票时长需在 5 分钟至 7 天之间');
  }
  return { options, durationMinutes };
}

function pollCheckText(content, poll) {
  if (!poll) return content;
  return [content, ...(poll.options || [])].filter(Boolean).join('\n');
}

function buildPollDocument(validated, now = Date.now()) {
  const durationMinutes = validated.durationMinutes;
  return {
    options: validated.options,
    counts: validated.options.map(() => 0),
    totalVotes: 0,
    durationMinutes,
    expiresAt: now + durationMinutes * 60000,
    version: 0,
  };
}

function samePollInput(savedPoll, validated) {
  if (!savedPoll && !validated) return true;
  if (!savedPoll || !validated) return false;
  return savedPoll.durationMinutes === validated.durationMinutes &&
    JSON.stringify(savedPoll.options || []) === JSON.stringify(validated.options || []);
}

// 普通未投票用户在投票结束前不会收到各选项的票数，防止通过接口提前窥探结果。
function presentPoll(poll, { viewerId = '', authorId = '', viewerVote = -1, now = Date.now() } = {}) {
  if (!poll || !Array.isArray(poll.options) || poll.options.length < MIN_OPTIONS) return null;
  const expiresAt = Number(poll.expiresAt) || 0;
  const ended = now >= expiresAt;
  const voted = Number.isInteger(viewerVote) && viewerVote >= 0 && viewerVote < poll.options.length;
  const isAuthor = Boolean(viewerId && authorId && viewerId === authorId);
  const showResults = ended || voted || isAuthor;
  const counts = Array.isArray(poll.counts) && poll.counts.length === poll.options.length
    ? poll.counts.map(value => Math.max(0, Number(value) || 0))
    : poll.options.map(() => 0);
  const totalVotes = Math.max(
    Number(poll.totalVotes) || 0,
    counts.reduce((sum, n) => sum + n, 0),
  );
  return {
    options: poll.options,
    totalVotes,
    durationMinutes: Number(poll.durationMinutes) || 1440,
    expiresAt,
    ended,
    isAuthor,
    viewerChoice: voted ? viewerVote : -1,
    version: Number(poll.version) || 0,
    ...(showResults ? { counts } : {}),
  };
}

function summarizePollResult(poll) {
  const options = Array.isArray(poll?.options) ? poll.options : [];
  const counts = Array.isArray(poll?.counts) && poll.counts.length === options.length
    ? poll.counts.map(n => Math.max(0, Number(n) || 0))
    : options.map(() => 0);
  const totalVotes = counts.reduce((sum, n) => sum + n, 0);
  if (totalVotes <= 0) return '无人参与投票';
  const maxCount = Math.max(...counts);
  const leaders = options.filter((_, index) => counts[index] === maxCount);
  const pct = Math.round((maxCount * 100) / totalVotes);
  if (leaders.length === 1) {
    return `${totalVotes} 人参与 ·「${leaders[0]}」以 ${pct}% 领先`;
  }
  return `${totalVotes} 人参与 · ${leaders.length} 个选项以 ${pct}% 并列`;
}

function createPollService(db, deps) {
  const { active, postId, postAuthorBlocked, present, profilesFor, excludeBlockedPosts, now: clock = () => Date.now() } = deps;
  const posts = db.collection('square_posts');
  const interactions = db.collection('square_interactions');

  async function readViewerVotes(postIds, viewerId) {
    if (!viewerId || !postIds.length) return new Map();
    const unique = [...new Set(postIds)];
    const votes = new Map();
    for (let start = 0; start < unique.length; start += 20) {
      const batch = unique.slice(start, start + 20);
      const ids = batch.map(id => voteDocId(id, viewerId));
      const { data } = await interactions.where({ _id: db.command.in(ids) }).limit(20).get();
      for (const row of data) {
        if (row && row.active === true && row.kind === 'poll_vote' && Number.isInteger(row.optionIndex)) {
          votes.set(row.postId, row.optionIndex);
        }
      }
    }
    return votes;
  }

  async function vote(event, user) {
    active(user);
    const id = postId(event.postId);
    const optionIndex = event.optionIndex;
    if (!Number.isSafeInteger(optionIndex) || optionIndex < 0 || optionIndex >= MAX_OPTIONS) {
      fail('INVALID_POLL', '请选择有效的投票选项');
    }
    let updatedPost = null;
    await db.runTransaction(async transaction => {
      const actor = (await transaction.collection('users').doc(user._id).get()).data;
      active(actor);
      const ref = transaction.collection('square_posts').doc(id);
      const post = (await ref.get()).data;
      if (!post || post.scope !== 'square' || post.status !== 'published') {
        fail('POST_NOT_FOUND', '动态不存在或已不可见');
      }
      if (!post.poll || !Array.isArray(post.poll.options) || post.poll.options.length < MIN_OPTIONS) {
        fail('POLL_NOT_FOUND', '该动态不包含投票');
      }
      if (await postAuthorBlocked(post, actor, transaction)) {
        fail('USER_BLOCKED', '对方已被你拉黑');
      }
      if (post.authorId === actor._id) {
        fail('POLL_AUTHOR_FORBIDDEN', '不能为自己发起的投票投票');
      }
      if (optionIndex < 0 || optionIndex >= post.poll.options.length) {
        fail('INVALID_POLL', '投票选项无效');
      }
      const now = clock();
      if (now >= Number(post.poll.expiresAt || 0)) {
        fail('POLL_EXPIRED', '投票已结束');
      }
      const voteRef = transaction.collection('square_interactions').doc(voteDocId(id, actor._id));
      const existingVote = (await voteRef.get()).data;
      if (existingVote && existingVote.active === true) {
        fail('POLL_ALREADY_VOTED', '你已经投过票了');
      }
      const prevCounts = Array.isArray(post.poll.counts) && post.poll.counts.length === post.poll.options.length
        ? post.poll.counts.map(n => Math.max(0, Number(n) || 0))
        : post.poll.options.map(() => 0);
      const nextCounts = prevCounts.slice();
      nextCounts[optionIndex] += 1;
      const nextTotal = nextCounts.reduce((sum, n) => sum + n, 0);
      const nextVersion = (Number(post.poll.version) || 0) + 1;
      const nextPoll = {
        ...post.poll,
        counts: nextCounts,
        totalVotes: nextTotal,
        version: nextVersion,
      };
      await voteRef.set({
        data: {
          userId: actor._id,
          postId: id,
          kind: 'poll_vote',
          active: true,
          optionIndex,
          votedAt: now,
          pollExpiresAt: Number(post.poll.expiresAt) || 0,
          notifRead: false,
          updatedAt: db.serverDate(),
        },
      });
      await ref.update({ data: { poll: nextPoll } });
      updatedPost = { ...post, poll: nextPoll };
    });
    const [presented] = await present([updatedPost], user);
    return { post: presented };
  }

  async function listNotifications(user) {
    active(user);
    const now = clock();
    const [voteResult, authoredResult] = await Promise.all([
      interactions.where({ userId: user._id, kind: 'poll_vote', active: true }).limit(40).get(),
      posts.where({ scope: 'square', status: 'published', authorId: user._id, hasPoll: true }).limit(20).get(),
    ]);
    const voteByPost = new Map();
    for (const row of voteResult.data || []) {
      if (row?.postId && Number(row.pollExpiresAt || 0) <= now) {
        voteByPost.set(row.postId, row);
      }
    }
    const postById = new Map();
    for (const row of authoredResult.data || []) {
      if (row?._id && row.poll && Number(row.poll.expiresAt || 0) <= now) {
        postById.set(row._id, row);
      }
    }
    const missingIds = [...voteByPost.keys()].filter(id => !postById.has(id));
    for (let start = 0; start < missingIds.length; start += 20) {
      const batch = missingIds.slice(start, start + 20);
      const { data } = await posts.where({ _id: db.command.in(batch) }).limit(20).get();
      for (const row of data || []) {
        if (row && row.scope === 'square' && row.status === 'published' && row.poll && Number(row.poll.expiresAt || 0) <= now) {
          postById.set(row._id, row);
        }
      }
    }
    const visiblePosts = await excludeBlockedPosts([...postById.values()], user);
    const authors = await profilesFor([...new Set(visiblePosts.map(row => row.authorId))]);
    const items = visiblePosts
      .map(post => {
        const isAuthor = post.authorId === user._id;
        const voteRow = voteByPost.get(post._id);
        const read = isAuthor ? post.pollAuthorNotifRead === true : voteRow?.notifRead === true;
        const content = typeof post.content === 'string' ? Array.from(post.content.trim()).slice(0, 60).join('') : '';
        return {
          id: post._id,
          postId: post._id,
          role: isAuthor ? 'author' : 'voter',
          title: isAuthor ? '你发起的投票已结束' : '你参与的投票已有结果',
          content,
          summary: summarizePollResult(post.poll),
          totalVotes: Math.max(0, Number(post.poll.totalVotes) || 0),
          endedAt: Number(post.poll.expiresAt) || 0,
          read,
          author: authors.get(post.authorId),
        };
      })
      .sort((a, b) => b.endedAt - a.endedAt || b.postId.localeCompare(a.postId))
      .slice(0, 30);
    const unreadCount = items.filter(item => !item.read).length;
    return { items, unreadCount };
  }

  async function markNotificationsRead(event, user) {
    active(user);
    const ids = Array.isArray(event.postIds)
      ? [...new Set(event.postIds.filter(id => typeof id === 'string' && /^p_[a-f0-9]{40}$/.test(id)))].slice(0, 30)
      : [];
    if (!ids.length) return { updated: 0 };
    const now = clock();
    let updated = 0;
    for (const id of ids) {
      const voteRef = interactions.doc(voteDocId(id, user._id));
      const voteRow = (await voteRef.get()).data;
      if (voteRow && voteRow.active === true && voteRow.kind === 'poll_vote' && voteRow.notifRead !== true && Number(voteRow.pollExpiresAt || 0) <= now) {
        await voteRef.update({ data: { notifRead: true, updatedAt: db.serverDate() } });
        updated++;
      }
      const postRef = posts.doc(id);
      const post = (await postRef.get()).data;
      if (post && post.scope === 'square' && post.status === 'published' && post.authorId === user._id &&
          post.poll && Number(post.poll.expiresAt || 0) <= now && post.pollAuthorNotifRead !== true) {
        await postRef.update({ data: { pollAuthorNotifRead: true } });
        updated++;
      }
    }
    return { updated };
  }

  return { readViewerVotes, vote, listNotifications, markNotificationsRead };
}

module.exports = {
  POLL_ACTIONS,
  POLL_CODES,
  MIN_OPTIONS,
  MAX_OPTIONS,
  MAX_OPTION_LENGTH,
  MIN_DURATION_MINUTES,
  MAX_DURATION_MINUTES,
  voteDocId,
  validatePollInput,
  pollCheckText,
  buildPollDocument,
  samePollInput,
  presentPoll,
  summarizePollResult,
  createPollService,
};
