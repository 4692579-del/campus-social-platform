const users = require('../../services/user');
const square = require('../../services/square');
const { buildPollDisplay, nextPollTickMs } = require('../../utils/poll');

const REVEAL_SETTLE_MS = 620;

Component({
  properties: {
    postId: String,
    poll: Object,
    compact: Boolean,
    readonly: Boolean,
  },
  data: {
    view: null,
    submittingIndex: -1,
    animatingReveal: false,
    barRevealing: false,
  },
  lifetimes: {
    attached() {
      this._attached = true;
      this._boundPostId = this.data.postId;
      this.syncView();
    },
    detached() {
      this._unloaded = true;
      this.clearTimers();
    },
  },
  pageLifetimes: {
    hide() {
      this._hidden = true;
      this.clearTimers();
      if (this.data.animatingReveal || this.data.barRevealing) {
        this.setData({ animatingReveal: false, barRevealing: false });
      }
    },
    show() {
      this._hidden = false;
      this.syncView();
    },
  },
  observers: {
    'postId, poll': function () {
      if (!this._attached || this._unloaded) return;
      if (this._boundPostId !== this.data.postId) {
        this._boundPostId = this.data.postId;
        this._voteRevealPostId = '';
        this._endedFetchedId = '';
        this.clearTimers();
        this.setData({ submittingIndex: -1, animatingReveal: false, barRevealing: false });
      }
      this.syncView();
    },
  },
  methods: {
    clearTimers() {
      if (this._tickTimer) { clearTimeout(this._tickTimer); this._tickTimer = null; }
      if (this._revealTimer) { clearTimeout(this._revealTimer); this._revealTimer = null; }
      if (this._revealSettleTimer) { clearTimeout(this._revealSettleTimer); this._revealSettleTimer = null; }
    },
    syncView() {
      if (this._unloaded) return;
      if (this._tickTimer) { clearTimeout(this._tickTimer); this._tickTimer = null; }
      const now = Date.now();
      const next = buildPollDisplay(this.data.poll, now);
      if (!next) {
        if (this.data.view) this.setData({ view: null });
        return;
      }
      const prev = this.data.view;
      const shouldReveal = Boolean(
        !this._hidden &&
        prev && !prev.showResults && next.showResults &&
        this._voteRevealPostId === this.data.postId,
      );
      if (shouldReveal) {
        this._voteRevealPostId = '';
        if (this._revealTimer) clearTimeout(this._revealTimer);
        if (this._revealSettleTimer) clearTimeout(this._revealSettleTimer);
        // 先在同高度内以 scaleX(0) 提交结果结构，再于下一帧同步展开结果条并滑移文字。
        this.setData({ view: next, animatingReveal: true, barRevealing: true }, () => {
          if (this._unloaded || this._hidden) return;
          const release = () => {
            this._revealTimer = null;
            if (this._unloaded || this._hidden) return;
            this.setData({ barRevealing: false });
            this._revealSettleTimer = setTimeout(() => {
              this._revealSettleTimer = null;
              if (!this._unloaded && this.data.animatingReveal) {
                this.setData({ animatingReveal: false });
              }
            }, REVEAL_SETTLE_MS);
          };
          this._revealTimer = setTimeout(release, 24);
        });
      } else if (JSON.stringify(prev) !== JSON.stringify(next)) {
        this.setData({ view: next });
      }

      if (next.needsEndedRefresh && !this._hidden && this.data.postId && this._endedFetchedId !== this.data.postId) {
        this._endedFetchedId = this.data.postId;
        square.detail(this.data.postId, true).catch(() => {});
      }

      if (!this._hidden && !next.ended && next.expiresAt > now) {
        const wait = nextPollTickMs(next.expiresAt, now);
        if (Number.isFinite(wait)) {
          this._tickTimer = setTimeout(() => {
            this._tickTimer = null;
            this.syncView();
          }, Math.min(2147483647, Math.max(200, wait)));
        }
      }
    },
    stopEvent() {},
    async onOptionTap(event) {
      if (this._unloaded || this._hidden || this.data.readonly) return;
      const view = this.data.view;
      const postId = this.data.postId;
      const optionIndex = Number(event?.currentTarget?.dataset?.index);
      if (!view || !view.canVote || view.showResults || this.data.submittingIndex >= 0) return;
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= view.options.length) return;
      if (!users.getCachedUser()) {
        this.triggerEvent('login', {}, { bubbles: true, composed: true });
        wx.navigateTo?.({ url: '/pages/login/index' });
        return;
      }
      const sessionVersion = users.getSessionVersion();
      this._voteRevealPostId = postId;
      this.setData({ submittingIndex: optionIndex });
      try {
        const confirmed = await square.votePoll(postId, optionIndex);
        if (this._unloaded || users.getSessionVersion() !== sessionVersion || this.data.postId !== postId) return;
        this.setData({ submittingIndex: -1 });
        // 如果宿主尚未通过属性回传最新投票结果，直接同步已确认数据并播放展开动画。
        if (confirmed?.poll && confirmed.poll !== this.data.poll) {
          this.setData({ poll: confirmed.poll });
        }
      } catch (error) {
        if (this._voteRevealPostId === postId) this._voteRevealPostId = '';
        if (this._unloaded || users.getSessionVersion() !== sessionVersion || this.data.postId !== postId) return;
        this.setData({ submittingIndex: -1 });
        if (error?.code === 'SESSION_CHANGED') return;
        if (error?.code === 'POLL_EXPIRED' || error?.code === 'POLL_ALREADY_VOTED') {
          square.detail(postId, true).catch(() => {});
        }
        getApp().showGlassToast?.({ title: error?.message || '投票失败，请重试' });
      }
    },
  },
});
