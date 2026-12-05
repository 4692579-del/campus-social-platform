const users = require('../../services/user');

// 按登录会话隔离的已提示记录：同一登录会话内，每条未看更新只转动提示一次；
// 退出登录或切换账号后 sessionKey 变化，记录自动清空，未看的时刻重新进入时会再转动提示一次。
let announcedSessionKey = '';
let announcedUnseenByAuthor = new Map();

function ensureAnnouncedSession() {
  const key = users.searchSessionKey();
  if (key !== announcedSessionKey) {
    announcedSessionKey = key;
    announcedUnseenByAuthor = new Map();
  }
  return key;
}

Component({
  properties: {
    user: { type: Object, value: null },
    groups: { type: Array, value: [] },
    publishPulse: { type: Number, value: 0 },
  },
  data: {
    ownGroup: null,
    otherGroups: [],
    ownLanding: false,
    ownSpinning: false,
    ownSettling: false,
    spinningMap: {},
    settlingMap: {},
  },
  lifetimes: {
    detached() {
      clearTimeout(this._landTimer);
      clearTimeout(this._spinTimer);
      clearTimeout(this._settleTimer);
      this.clearOtherTimers();
    },
  },
  observers: {
    groups(list) {
      const arr = Array.isArray(list) ? list : [];
      const ownGroup = arr.find(g => g.isOwn) || null;
      const otherGroups = arr.filter(g => !g.isOwn);
      const hasPending = Boolean(ownGroup && ownGroup.items && ownGroup.items.some(i => i.pending));
      this._hasPending = hasPending;
      this.setData({ ownGroup, otherGroups });
      if (!hasPending && this.data.ownSpinning && this._minSpinDone) {
        this.finishRingSpin();
      }
      this.triggerUnseenSpins(otherGroups);
    },
    publishPulse(pulse) {
      if (!pulse) return;
      this.startPublishRingAnimation();
    },
  },
  methods: {
    clearOtherTimers() {
      if (!this._otherTimers) return;
      for (const timers of this._otherTimers.values()) {
        clearTimeout(timers.spin);
        clearTimeout(timers.settle);
      }
      this._otherTimers.clear();
    },
    triggerUnseenSpins(otherGroups) {
      const sessionKey = ensureAnnouncedSession();
      if (this._lastSessionKey && this._lastSessionKey !== sessionKey) {
        this.clearOtherTimers();
        if (Object.keys(this.data.spinningMap).length || Object.keys(this.data.settlingMap).length) {
          this.setData({ spinningMap: {}, settlingMap: {} });
        }
      }
      this._lastSessionKey = sessionKey;

      const toSpin = [];
      for (const group of otherGroups) {
        const authorId = group && group.authorId;
        if (!authorId || !group.hasUnseen) continue;
        const newest = group.items && group.items[0];
        const marker = (newest && newest._id) || String(group.latestAt || '');
        if (!marker) continue;
        if (announcedUnseenByAuthor.get(authorId) !== marker) {
          announcedUnseenByAuthor.set(authorId, marker);
          toSpin.push(authorId);
        }
      }
      if (!toSpin.length) return;

      if (!this._otherTimers) this._otherTimers = new Map();
      const patch = {};
      for (const authorId of toSpin) {
        const existing = this._otherTimers.get(authorId);
        if (existing) {
          clearTimeout(existing.spin);
          clearTimeout(existing.settle);
        }
        patch[`spinningMap.${authorId}`] = true;
        patch[`settlingMap.${authorId}`] = false;
        const record = { spin: null, settle: null };
        record.spin = setTimeout(() => {
          record.spin = null;
          if (this._lastSessionKey !== ensureAnnouncedSession()) return;
          this.setData({
            [`spinningMap.${authorId}`]: false,
            [`settlingMap.${authorId}`]: true,
          });
          record.settle = setTimeout(() => {
            record.settle = null;
            this._otherTimers && this._otherTimers.delete(authorId);
            this.setData({ [`settlingMap.${authorId}`]: false });
          }, 360);
        }, 1150);
        this._otherTimers.set(authorId, record);
      }
      this.setData(patch);
    },
    getOwnAvatarRect(callback) {
      const query = this.createSelectorQuery();
      query.select('.story-own-ring').boundingClientRect(rect => {
        if (typeof callback === 'function') callback(rect || null);
      }).exec();
    },
    startPublishRingAnimation() {
      clearTimeout(this._landTimer);
      clearTimeout(this._spinTimer);
      clearTimeout(this._settleTimer);
      this._minSpinDone = false;
      this.setData({ ownLanding: true, ownSpinning: true, ownSettling: false });
      this._landTimer = setTimeout(() => {
        this._landTimer = null;
        this.setData({ ownLanding: false });
      }, 360);
      // 至少完整转动一圈（1150ms），若后台仍在上传则持续转圈直到上传落库后再合拢成实心亮彩环。
      this._spinTimer = setTimeout(() => {
        this._spinTimer = null;
        this._minSpinDone = true;
        if (!this._hasPending) {
          this.finishRingSpin();
        }
      }, 1150);
    },
    finishRingSpin() {
      if (!this.data.ownSpinning) return;
      clearTimeout(this._settleTimer);
      this.setData({ ownSpinning: false, ownSettling: true });
      this._settleTimer = setTimeout(() => {
        this._settleTimer = null;
        this.setData({ ownSettling: false });
      }, 360);
    },
    onTapOwn() {
      if (this.data.ownGroup) {
        this.triggerEvent('open', { authorId: this.data.ownGroup.authorId });
      } else {
        this.triggerEvent('create');
      }
    },
    onTapAdd() {
      this.triggerEvent('create');
    },
    onTapOther(event) {
      const authorId = event.currentTarget.dataset.author;
      if (authorId) this.triggerEvent('open', { authorId });
    },
  },
});
