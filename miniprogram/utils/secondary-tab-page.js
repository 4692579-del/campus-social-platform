const { DEFAULT_LAYOUT, readTabLayout, patchState } = require('./tab-page-layout');

// 占位内容模块与搜索模块共用顶部测量和底栏状态同步。
module.exports = function secondaryTabPage(index, extra = {}) {
  return {
    ...extra,
    data: { ...DEFAULT_LAYOUT, ...extra.data },
    onLoad() { this.updateTabLayout(); },
    onShow() {
      this._visible = true;
      this.syncNavigation();
    },
    onReady() { this.syncNavigation(); },
    onHide() { this._visible = false; },
    onUnload() { this._visible = false; this._unloaded = true; },
    onResize() { this.updateTabLayout(); },
    updateTabLayout() {
      const { navTop, navButtonHeight, navHeight } = readTabLayout(wx);
      patchState(this, { navTop, navButtonHeight, navHeight });
    },
    syncNavigation() {
      const bar = typeof this.getShellDock === 'function' && this.getShellDock();
      if (!bar || this._unloaded || this._visible === false) return;
      const values = { compact: false, menuOpen: false, authBlocked: false, commentsOpen: false, composerOpen: false };
      if (typeof bar.syncFromPage === 'function') bar.syncFromPage(index, values);
      else if (!bar._switching) patchState(bar, { ...values, selected: index });
    },
  };
};
