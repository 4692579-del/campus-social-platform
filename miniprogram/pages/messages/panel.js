const secondaryTabPage = require('../../utils/secondary-tab-page');
const users = require('../../services/user');
const square = require('../../services/square');

const base = secondaryTabPage(2);

function formatEndedTime(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '';
  const elapsed = Math.max(0, Date.now() - value);
  if (elapsed < 60000) return '刚刚';
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)}分钟前`;
  if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)}小时前`;
  const d = new Date(value + 8 * 3600000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

function presentItems(items = []) {
  return items.map(item => ({ ...item, endedTimeText: formatEndedTime(item.endedAt) }));
}

require('../../shell/panel')(2, {
  ...base,
  data: {
    ...base.data,
    notifications: [],
    refreshing: false,
    logged: false,
  },
  onShow() {
    base.onShow.call(this);
    const user = users.getCachedUser();
    const key = users.searchSessionKey();
    const switched = this._owner !== key;
    this._owner = key;
    if (!user) {
      if (switched || this.data.logged || this.data.notifications.length) {
        this.setData({ logged: false, notifications: [], refreshing: false });
      }
      return;
    }
    const cached = square.cachedPollNotifications?.();
    const patch = {};
    if (!this.data.logged) patch.logged = true;
    if (switched) patch.notifications = cached?.items ? presentItems(cached.items) : [];
    else if (cached?.items) {
      const next = presentItems(cached.items);
      if (JSON.stringify(next) !== JSON.stringify(this.data.notifications)) patch.notifications = next;
    }
    if (Object.keys(patch).length) this.setData(patch);
    this.loadNotifications(false);
  },
  async loadNotifications(force = false, pulling = false) {
    const key = this._owner;
    if (!this._visible || !users.getCachedUser() || key !== users.searchSessionKey()) return;
    if (pulling && !this.data.refreshing) this.setData({ refreshing: true });
    try {
      const result = await square.listPollNotifications({ force });
      if (!this._visible || this._unloaded || key !== users.searchSessionKey()) return;
      const next = presentItems(result?.items || []);
      if (JSON.stringify(next) !== JSON.stringify(this.data.notifications)) {
        this.setData({ notifications: next });
      }
    } catch (_) {
      // 保留已有缓存或空状态，不伪造通知。
    } finally {
      if (!this._unloaded && this.data.refreshing) this.setData({ refreshing: false });
    }
  },
  pullNotifications() {
    this.loadNotifications(true, true);
  },
  openNotification(event) {
    if (!this._visible || this._unloaded || this._opening) return;
    const postId = event?.currentTarget?.dataset?.postId;
    if (!/^p_[a-f0-9]{40}$/.test(postId || '')) return;
    const index = this.data.notifications.findIndex(item => item.postId === postId);
    if (index >= 0 && !this.data.notifications[index].read) {
      this.setData({ [`notifications[${index}].read`]: true });
      square.markPollNotificationsRead([postId]).catch(() => {});
    }
    this._opening = true;
    wx.navigateTo({
      url: `/pages/square-detail/index?id=${postId}`,
      complete: () => { this._opening = false; },
    });
  },
  onHide() {
    this._opening = false;
    base.onHide.call(this);
  },
});
