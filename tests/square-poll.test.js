const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSquareService } = require('../cloudfunctions/userServiceNode20/square');
const {
  clampPollDuration,
  formatPollDuration,
  validatePollDraft,
  buildPollDisplay,
} = require('../miniprogram/utils/poll');
const { composerFixture } = require('./helpers/square-composer-fixture');
const { runSource } = require('./helpers/vm-source');
const { applyPageData } = require('./helpers/post-actions-fixture');

function createBackendFixture({ checkText } = {}) {
  let currentTime = 1700000000000;
  const tables = {
    users: {
      u_alice: { _id: 'u_alice', accountId: '11111111', nickname: '爱丽丝', status: 'active', role: 'student', schoolId: 'sch_1', certificationStatus: 'approved' },
      u_bob: { _id: 'u_bob', accountId: '22222222', nickname: '鲍勃', status: 'active', role: 'user', certificationStatus: 'unverified' },
      u_carol: { _id: 'u_carol', accountId: '33333333', nickname: '卡罗尔', status: 'active', role: 'user', certificationStatus: 'unverified' },
    },
    account_ids: {
      11111111: { _id: '11111111', userId: 'u_alice' },
      22222222: { _id: '22222222', userId: 'u_bob' },
      33333333: { _id: '33333333', userId: 'u_carol' },
    },
    square_posts: {},
    square_interactions: {},
    user_follows: {},
    square_replies: {},
    square_reply_children: {},
    square_comment_states: {},
    square_reports: {},
  };
  const checkedTexts = [];
  const matches = (row, query) => Object.entries(query || {}).every(([key, expected]) => {
    if (typeof expected === 'function') return expected(row[key]);
    return row[key] === expected;
  });
  const db = {
    serverDate: () => new Date(currentTime),
    command: {
      in: list => value => list.includes(value),
      lt: target => value => value < target,
      exists: flag => value => (value !== undefined) === flag,
      aggregate: { sum: () => 0 },
    },
    runTransaction: async fn => ({ result: await fn(db) }),
    collection(name) {
      const table = tables[name] || (tables[name] = {});
      return {
        doc(id) {
          return {
            get: async () => ({ data: table[id] ? structuredClone(table[id]) : undefined }),
            set: async ({ data }) => { table[id] = { _id: id, ...structuredClone(data) }; },
            update: async ({ data }) => {
              if (!table[id]) throw new Error('doc not found');
              table[id] = { ...table[id], ...structuredClone(data) };
            },
            remove: async () => { delete table[id]; },
          };
        },
        where(query) {
          let rows = Object.values(table).filter(row => matches(row, query));
          return {
            orderBy(field, dir) {
              rows.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === 'asc' ? 1 : -1));
              return this;
            },
            skip(n) { rows = rows.slice(n); return this; },
            limit(n) { rows = rows.slice(0, n); return this; },
            count: async () => ({ total: rows.length }),
            get: async () => ({ data: structuredClone(rows) }),
          };
        },
        aggregate() {
          return {
            match() { return this; },
            group() { return this; },
            end: async () => ({ list: [] }),
          };
        },
      };
    },
  };
  const service = createSquareService(db, {
    now: () => currentTime,
    checkText: async (content, openid) => {
      checkedTexts.push(content);
      return checkText ? checkText(content, openid) : !content.includes('违禁');
    },
  });
  const call = (who, action, event = {}) => service(action, event, tables.users[who], { openid: who, env: 'test-env' });
  return {
    tables,
    checkedTexts,
    call,
    now: () => currentTime,
    advance(ms) { currentTime += ms; },
  };
}

test('投票时长裁剪、校验与结果投影：并列、无人投票与剩余时间', () => {
  assert.deepEqual(clampPollDuration(7, 5, 30), { days: 7, hours: 0, minutes: 0, totalMinutes: 10080 });
  assert.deepEqual(clampPollDuration(0, 0, 1), { days: 0, hours: 0, minutes: 5, totalMinutes: 5 });
  assert.equal(formatPollDuration(1440), '1 天');
  assert.equal(formatPollDuration(150), '2 小时 30 分钟');
  assert.equal(validatePollDraft(['苹果', '苹果'], 1440).duplicate, true);
  assert.equal(validatePollDraft(['A', 'B'], 4).valid, false);
  assert.equal(validatePollDraft(['A', 'B'], 10081).valid, false);
  assert.equal(validatePollDraft(['A', 'B'], 1440).valid, true);

  const now = 1000000;
  // 无人投票结束：不指定获胜选项
  const zeroEnded = buildPollDisplay({ options: ['甲', '乙'], counts: [0, 0], totalVotes: 0, expiresAt: now - 10, ended: true, viewerChoice: -1 }, now);
  assert.equal(zeroEnded.showResults, true);
  assert.equal(zeroEnded.options.every(o => o.percent === 0 && !o.isLeader), true);
  assert.equal(zeroEnded.footerText, '0 人参与 · 最终结果');

  // 全部并列结束（50%/50%）：不强行指定单一获胜项
  const allTieEnded = buildPollDisplay({ options: ['甲', '乙'], counts: [2, 2], totalVotes: 4, expiresAt: now - 10, ended: true, viewerChoice: 0 }, now);
  assert.equal(allTieEnded.options[0].isLeader, false);
  assert.equal(allTieEnded.options[1].isLeader, false);
  assert.equal(allTieEnded.options[0].isSelected, true);

  // 部分并列领先（40%/40%/20%）：两个第一同等高亮
  const partialTie = buildPollDisplay({ options: ['甲', '乙', '丙'], counts: [2, 2, 1], totalVotes: 5, expiresAt: now - 10, ended: true, viewerChoice: 2 }, now);
  assert.deepEqual(partialTie.options.map(o => o.isLeader), [true, true, false]);
  assert.deepEqual(partialTie.options.map(o => o.isSelected), [false, false, true]);
});

test('云端投票全链路：校验安全审核、未投票隐藏票数、防重复并发/过期/自投、删除与结束通知', async () => {
  const f = createBackendFixture();
  const reqId = (n) => `poll_req_${String(n).padStart(12, '0')}`;

  // 校园圈不允许发投票
  await assert.rejects(
    f.call('u_alice', 'publishCampusPost', {
      schoolId: 'sch_1',
      post: { scope: 'campus', campusSection: 'chat', content: '校园投票', requestId: reqId(1), poll: { options: ['A', 'B'], durationMinutes: 60 } },
    }),
    err => err.code === 'INVALID_POST',
  );

  // 投票不能与图片混发
  await assert.rejects(
    f.call('u_alice', 'publishSquarePost', {
      post: { scope: 'square', content: '混发', requestId: reqId(2), images: ['cloud://test-env.bucket/square-uploads/u_alice/a.jpg'], poll: { options: ['A', 'B'], durationMinutes: 60 } },
    }),
    err => err.code === 'INVALID_POLL',
  );

  // 投票选项纳入文本安全审核
  await assert.rejects(
    f.call('u_alice', 'publishSquarePost', {
      post: { scope: 'square', content: '午饭吃什么', requestId: reqId(3), poll: { options: ['面条', '包含违禁词'], durationMinutes: 60 } },
    }),
    err => err.code === 'CONTENT_REJECTED',
  );
  assert.ok(f.checkedTexts.some(item => item.includes('包含违禁词')));

  // 正常发布广场投票
  const created = await f.call('u_alice', 'publishSquarePost', {
    post: { scope: 'square', content: '周末去哪玩？', requestId: reqId(4), poll: { options: ['爬山', '看展', '宅家'], durationMinutes: 30 } },
  });
  const postId = created.post._id;
  assert.equal(created.post.poll.isAuthor, true);
  assert.deepEqual(created.post.poll.counts, [0, 0, 0]);
  assert.equal(created.post.poll.expiresAt, f.now() + 30 * 60000);

  // 作者不能给自己的投票投票
  await assert.rejects(
    f.call('u_alice', 'voteSquarePoll', { postId, optionIndex: 0 }),
    err => err.code === 'POLL_AUTHOR_FORBIDDEN',
  );

  // 未投票的普通用户看不到各选项得票结果（防止通过接口窥探）
  const bobBefore = await f.call('u_bob', 'getSquarePost', { postId, personalize: true });
  assert.equal(bobBefore.post.poll.counts, undefined);
  assert.equal(bobBefore.post.poll.viewerChoice, -1);
  assert.equal(bobBefore.post.poll.totalVotes, 0);

  // 鲍勃投票成功，看到真实票数与自己的选择
  const bobVoted = await f.call('u_bob', 'voteSquarePoll', { postId, optionIndex: 1 });
  assert.deepEqual(bobVoted.post.poll.counts, [0, 1, 0]);
  assert.equal(bobVoted.post.poll.viewerChoice, 1);
  assert.equal(bobVoted.post.poll.totalVotes, 1);

  // 不可重复投票或修改选择
  await assert.rejects(
    f.call('u_bob', 'voteSquarePoll', { postId, optionIndex: 2 }),
    err => err.code === 'POLL_ALREADY_VOTED',
  );

  // 未到期时卡罗尔依然看不到分项票数，仅见参与总数
  const carolBefore = await f.call('u_carol', 'getSquarePost', { postId, personalize: true });
  assert.equal(carolBefore.post.poll.counts, undefined);
  assert.equal(carolBefore.post.poll.totalVotes, 1);

  // 编辑含投票动态不能添加图片
  await assert.rejects(
    f.call('u_alice', 'editSquarePost', {
      post: { postId, content: '补充说明', images: ['cloud://test-env.bucket/square-uploads/u_alice/a.jpg'] },
    }),
    err => err.code === 'INVALID_POLL',
  );

  // 投票未结束前不产生结果通知
  assert.equal((await f.call('u_bob', 'listSquarePollNotifications')).items.length, 0);

  // 时间推进至投票结束
  f.advance(31 * 60000);

  // 到期后停止接受新投票
  await assert.rejects(
    f.call('u_carol', 'voteSquarePoll', { postId, optionIndex: 0 }),
    err => err.code === 'POLL_EXPIRED',
  );

  // 未投票的卡罗尔在结束后直接看到最终结果
  const carolAfter = await f.call('u_carol', 'getSquarePost', { postId, personalize: true });
  assert.equal(carolAfter.post.poll.ended, true);
  assert.deepEqual(carolAfter.post.poll.counts, [0, 1, 0]);

  // 参与者鲍勃与发布者爱丽丝收到结果通知，并可标为已读
  const bobNotifs = await f.call('u_bob', 'listSquarePollNotifications');
  assert.equal(bobNotifs.items.length, 1);
  assert.equal(bobNotifs.items[0].postId, postId);
  assert.equal(bobNotifs.items[0].read, false);
  assert.match(bobNotifs.items[0].summary, /看展/);

  const aliceNotifs = await f.call('u_alice', 'listSquarePollNotifications');
  assert.equal(aliceNotifs.items.length, 1);
  assert.equal(aliceNotifs.items[0].role, 'author');

  await f.call('u_bob', 'markSquarePollNotificationsRead', { postIds: [postId] });
  const bobNotifsAfter = await f.call('u_bob', 'listSquarePollNotifications');
  assert.equal(bobNotifsAfter.unreadCount, 0);
  assert.equal(bobNotifsAfter.items[0].read, true);

  // 删除动态后通知中不再出现
  await f.call('u_alice', 'deleteSquarePost', { postId });
  assert.equal((await f.call('u_bob', 'listSquarePollNotifications')).items.length, 0);
});

test('发布页投票入口替换GIF、媒体互斥、选项增删、草稿保存恢复与发布负载', async () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-composer/index.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-composer/index.wxss'), 'utf8');
  assert.doesNotMatch(wxml, /comment-gif\.svg/);
  assert.doesNotMatch(wxml, /comment-poll-active\.svg/);
  assert.doesNotMatch(wxml, /compose-poll-remove|移除投票/);
  assert.doesNotMatch(wxml, /poll-trigger[^"]*is-active/);
  assert.doesNotMatch(wxss, /poll-trigger\.is-active/);
  assert.match(wxml, /comment-poll\.svg/);
  assert.match(wxss, /\.compose-poll-input-box \.compose-poll-option-remove\b/);
  assert.match(wxss, /\.compose-poll-add-slot \.compose-poll-add\b/);
  assert.match(wxss, /\.compose-poll-footer \.compose-poll-duration\b/);
  assert.match(wxml, /<picker\b[^>]*mode="multiSelector"[^>]*range="{{pollDurationRange}}"/);
  assert.doesNotMatch(wxml, /poll-duration-sheet|picker-view/);
  assert.doesNotMatch(wxss, /\.poll-duration-sheet|\.poll-picker-view/);

  const storage = new Map();
  const f = composerFixture({
    storage,
    chooseImages: async () => [{ key: 'img1', path: '/tmp/1.jpg', fileID: '', type: 'jpg' }],
  });
  await f.attach();
  const c = f.component;

  // 打开投票后相册互斥禁用，默认2个选项，无正文不能发布
  c.togglePoll();
  assert.equal(c.data.pollActive, true);
  assert.equal(c.data.pollOptions.length, 2);
  assert.equal(c.data.canPublish, false);

  // 投票激活时调用选图被拦截，不清空投票
  await c.choosePostImages();
  assert.equal(c.data.images.length, 0);
  assert.equal(c.data.pollActive, true);

  // 填正文和重复选项：提示重复且不可发布
  c.onInput({ detail: { value: '今晚吃什么？' } });
  const k0 = c.data.pollOptions[0].key;
  const k1 = c.data.pollOptions[1].key;
  c.onPollOptionInput({ currentTarget: { dataset: { key: k0 } }, detail: { value: '火锅' } });
  c.onPollOptionInput({ currentTarget: { dataset: { key: k1 } }, detail: { value: '火锅' } });
  assert.equal(c.data.pollError, '选项不能重复');
  assert.equal(c.data.canPublish, false);

  // 修改第二项并添加至最多4项，超出25字截断
  c.onPollOptionInput({ currentTarget: { dataset: { key: k1 } }, detail: { value: '烤肉'.repeat(20) } });
  assert.equal(Array.from(c.data.pollOptions[1].value).length, 25);
  assert.equal(c.data.pollError, '');
  assert.equal(c.data.canPublish, true);

  c.addPollOption();
  c.addPollOption();
  c.addPollOption(); // 超过4项被忽略
  assert.equal(c.data.pollOptions.length, 4);
  assert.equal(c.data.canPublish, false); // 新增空选项未填写

  // 删除两项恢复为2项并修改时长（裁剪 0天0时2分 -> 5分钟）
  c.removePollOption({ currentTarget: { dataset: { key: c.data.pollOptions[3].key } } });
  c.removePollOption({ currentTarget: { dataset: { key: c.data.pollOptions[2].key } } });
  f.flushClose();
  assert.equal(c.data.pollOptions.length, 2);
  c.onPollDurationChange({ detail: { value: [0, 0, 2] } });
  assert.equal(c.data.pollDurationMinutes, 5);
  assert.equal(c.data.canPublish, true);

  // 保存草稿并在新发布器中完整恢复投票内容
  await c.saveAndClose();
  const savedDraftId = c._activeDraft.id;
  f.detach();

  const f2 = composerFixture({ storage, draftId: savedDraftId, draftOwnerId: 'alice' });
  await f2.attach();
  assert.equal(f2.component.data.pollActive, true);
  assert.equal(f2.component.data.pollDurationMinutes, 5);
  assert.equal(f2.component.data.pollOptions[0].value, '火锅');

  // 发布动态提交真实 poll 负载
  f2.component.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f2.calls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(f2.calls[0].poll)), {
    options: ['火锅', '烤肉'.repeat(12) + '烤'],
    durationMinutes: 5,
  });
  f2.detach();

  // 有图片时投票按钮被互斥拦截，删除全部图片后恢复可用
  const f3 = composerFixture({
    chooseImages: async () => [{ key: 'img2', path: '/tmp/2.jpg', fileID: '', type: 'jpg' }],
  });
  await f3.attach();
  await f3.component.choosePostImages();
  assert.equal(f3.component.data.images.length, 1);
  f3.component.togglePoll();
  assert.equal(f3.component.data.pollActive, false);
  f3.component.removeImage({ currentTarget: { dataset: { key: 'img2', index: 0 } } });
  f3.flushClose();
  f3.component.togglePoll();
  assert.equal(f3.component.data.pollActive, true);
  // 再次点击投票按钮可直接收起投票（即使已输入选项）
  f3.component.onPollOptionInput({ currentTarget: { dataset: { key: f3.component.data.pollOptions[0].key } }, detail: { value: '选项A' } });
  f3.component.togglePoll();
  assert.equal(f3.component.data.pollActive, false);
  f3.detach();
});

test('投票组件首次投票触发平滑展开动画，重进不重播，失败恢复未投票状态', async () => {
  let definition, voteAction;
  const toasts = [], timers = new Map();
  let timerId = 0;
  const user = { _id: 'u_bob', accountId: '22222222' };
  const users = { getCachedUser: () => user, getSessionVersion: () => 1 };
  const square = {
    votePoll: (...args) => voteAction(...args),
    detail: async () => ({}),
  };
  runSource('miniprogram/components/square-poll/index.js', {
    Component: def => { definition = def; },
    getApp: () => ({ showGlassToast: ({ title }) => toasts.push(title) }),
    wx: {},
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    require: id => id.includes('services/user') ? users : id.includes('services/square') ? square : require('../miniprogram/utils/poll'),
  });

  const mount = (poll) => {
    const inst = {
      ...definition.methods,
      data: { ...structuredClone(definition.data), postId: 'p_' + '1'.repeat(40), poll },
      setData(patch, cb) {
        applyPageData(this.data, patch);
        if (Object.hasOwn(patch, 'poll')) definition.observers['postId, poll'].call(this);
        cb?.();
      },
      triggerEvent() {},
    };
    definition.lifetimes.attached.call(inst);
    return inst;
  };

  const now = Date.now();
  const initialPoll = { options: ['蓝队', '红队'], totalVotes: 1, expiresAt: now + 3600000, ended: false, isAuthor: false, viewerChoice: -1, version: 1 };
  const inst = mount(initialPoll);
  assert.equal(inst.data.view.showResults, false);

  // 失败回退未投票状态并提示
  voteAction = async () => { throw new Error('网络异常'); };
  await inst.onOptionTap({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(inst.data.view.showResults, false);
  assert.equal(inst.data.submittingIndex, -1);
  assert.deepEqual(toasts, ['网络异常']);

  // 成功投票后触发 barRevealing 过渡并在下一帧展开结果条
  const confirmedPoll = { ...initialPoll, counts: [2, 0], totalVotes: 2, viewerChoice: 0, version: 2 };
  voteAction = async () => ({ _id: inst.data.postId, poll: confirmedPoll });
  await inst.onOptionTap({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(inst.data.view.showResults, true);
  assert.equal(inst.data.animatingReveal, true);
  assert.equal(inst.data.barRevealing, true);
  const revealEntry = [...timers.values()].find(t => t.ms === 24);
  assert.ok(revealEntry);
  revealEntry.fn();
  assert.equal(inst.data.barRevealing, false);

  // 重新进入页面挂载已投票数据：直接展示结果，不重播首次动画
  const reopened = mount(confirmedPoll);
  assert.equal(reopened.data.view.showResults, true);
  assert.equal(reopened.data.animatingReveal, false);
  assert.equal(reopened.data.barRevealing, false);
});
