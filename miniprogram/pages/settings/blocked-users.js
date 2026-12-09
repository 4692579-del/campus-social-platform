const users = require('../../services/user');
const square = require('../../services/square');

Page({
  data: { items: [], hasMore: false, loading: false, loadingMore: false, error: '', loaded: false },
  onLoad() { this.showCached(); },
  onShow() {
    this._visible = true;
    this.showCached();
    return this.load();
  },
  onHide() {
    this._visible = false;
    this._request = null;
  },
  onUnload() { this.onHide(); },
  showCached() {
    const result = square.cachedBlockedUsers();
    this.setData({
      items: result?.items || [], hasMore: Boolean(result?.hasMore), loaded: Boolean(result),
      loading: false, loadingMore: false, error: '',
    });
  },
  async load({ more = false, force = false } = {}) {
    if (!this._visible || this._request || this._returning) return;
    if (!users.getCachedUser()) {
      this.back();
      return;
    }
    const request = this._request = {};
    const session = users.searchSessionKey();
    this.setData({ loading: !more && !this.data.loaded, loadingMore: more, error: '' });
    try {
      const result = await square.getBlockedUsers({ more, force });
      if (this._request !== request) return;
      if (session !== users.searchSessionKey()) { this.showCached(); return; }
      if (result) this.setData({ items: result.items, hasMore: result.hasMore, loaded: true });
    } catch (error) {
      if (this._request !== request) return;
      if (session !== users.searchSessionKey() || error.code === 'BLOCK_CHANGED') this.showCached();
      if (!users.getCachedUser()) { this.back(); return; }
      this.setData({ error: error.message || '黑名单读取失败，请重试' });
    } finally {
      if (this._request === request) {
        this._request = null;
        this.setData({ loading: false, loadingMore: false });
      }
    }
  },
  retry() { return this.load({ force: true }); },
  loadMore() {
    if (this.data.hasMore && !this.data.error) return this.load({ more: true });
  },
  onReachBottom() { this.loadMore(); },
  back() {
    if (this._returning) return;
    this._returning = true;
    wx.navigateBack({ fail: () => wx.redirectTo({
      url: '/pages/settings/section?id=privacy',
      fail: () => { this._returning = false; },
    }) });
  },
});
