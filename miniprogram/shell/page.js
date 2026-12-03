const { routes } = require('./navigation');

module.exports = function shellPage(entry) {
  return {
    data: { entry, active: entry, visited: routes.map((_, index) => index === entry) },
    activePanel() { return this.selectComponent('#panel-' + this.data.active); },
    onLoad(options) { this.entryOptions = options; },
    onShow() {
      this.shellVisible = true;
      if (this.pendingTab) {
        const { index } = this.pendingTab;
        this.pendingTab = null;
        this.selectShellTab(index);
      }
      this.activatePanel();
    },
    onReady() {
      this.selectComponent('#shell-dock')?.initializeTab(this.data.active);
      this.activatePanel();
    },
    onHide() {
      this.shellVisible = false;
      this.composePending = false;
      this.deactivatePanel();
    },
    onResize(event) {
      this.lastResize = event;
      if (this.visiblePanel) {
        this.visiblePanel.shellResize = event;
        this.visiblePanel.onResize?.(event);
      }
    },
    onShareAppMessage() { return { path: routes[this.data.active] }; },
    panelReady(event) {
      const panel = this.selectComponent('#panel-' + event.detail.index);
      if (!panel) return;
      panel.connect(this);
      this.activatePanel();
    },
    activatePanel() {
      const panel = this.activePanel();
      if (!this.shellVisible || this.pendingPaint || !panel?.shell || panel === this.visiblePanel) return;
      this.visiblePanel = panel;
      if (panel.shellReady && panel.shellResize !== this.lastResize) panel.onResize?.(this.lastResize);
      panel.shellResize = this.lastResize;
      panel.onShow?.();
      if (!panel.shellReady) {
        panel.shellReady = true;
        panel.onReady?.();
      }
      if (this.composePending && this.data.active === 0) {
        this.composePending = false;
        panel.openComposer?.();
      }
    },
    deactivatePanel() {
      const panel = this.visiblePanel;
      this.visiblePanel = null;
      panel?.onHide?.();
    },
    selectFromDock(event) { if (this.shellVisible) this.selectShellTab(event.detail.index); },
    selectShellTab(index) {
      if (!routes[index] || index === this.data.active) return;
      this.composePending = index === 0 && this.composePending;
      const dock = this.selectComponent('#shell-dock');
      dock?.selectTab(index, this.data.active);
      this.deactivatePanel();
      const paint = this.pendingPaint = {};
      this.setData({ active: index, ['visited[' + index + ']']: true }, () => {
        if (this.pendingPaint !== paint) return;
        this.pendingPaint = null;
        this.activatePanel();
      });
    },
    compose() {
      if (!this.shellVisible) return;
      if (this.data.active === 0 && this.visiblePanel) return this.visiblePanel.openComposer?.();
      this.composePending = true;
      this.selectShellTab(0);
    },
    expandDock() {
      const panel = this.activePanel();
      if (panel?.revealHomeChrome) panel.revealHomeChrome();
      else panel?.setSearchCompact?.({ compact: false });
    },
    closeMenu() { this.activePanel()?.closeMenu?.(); },
    prepareMenuReturn() { this.activePanel()?.prepareMenuReturn?.(); },
    onLoginPageSuccess(user) { this.activePanel()?.onLoginPageSuccess?.(user); },
    onLoginPageCancel() { this.activePanel()?.onLoginPageCancel?.(); },
  };
};
