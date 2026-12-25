const { routes } = require('./navigation');

const TAB_TRANSITION_SETTLE_MS = 300;

module.exports = function shellPage(entry) {
  return {
    data: {
      entry,
      active: entry,
      visited: routes.map((_, index) => index === entry),
      exiting: -1,
      transitionDir: '',
      transitionPhase: '',
    },
    activePanel() { return this.selectComponent('#panel-' + this.data.active); },
    onLoad(options) { this.entryOptions = options; },
    onShow() {
      this.shellVisible = true;
      if (typeof wx !== 'undefined' && wx.cloud && this.data.active !== 1) require('../services/chat').badge(this);
      if (this.pendingTab) {
        const { index } = this.pendingTab;
        this.pendingTab = null;
        this.selectShellTab(index, { animate: false });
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
      this.clearTabTransition(true);
      this.deactivatePanel();
    },
    onUnload() {
      this.shellVisible = false;
      this.clearTabTransition(false);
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
    flushPendingDeactivate() {
      const pending = this.pendingDeactivate;
      this.pendingDeactivate = null;
      pending?.onHide?.();
    },
    // 仅推迟可丢弃的次要工作。账号校验、首屏数据和用户主动操作始终立即执行。
    deferPanelTask(panel, name, run) {
      if (!this.shellVisible || panel !== this.visiblePanel) return true;
      if (!this._afterTransition) return false;
      this._afterTransition.set(name, run);
      return true;
    },
    clearTabTransition(resetData = true) {
      this._afterTransition = null;
      this.pendingPaint = null;
      if (this._transitionTimer != null) {
        clearTimeout(this._transitionTimer);
        this._transitionTimer = null;
      }
      this._transitionToken = (this._transitionToken || 0) + 1;
      if (resetData && (this.data.exiting !== -1 || this.data.transitionDir)) {
        this.setData({ exiting: -1, transitionDir: '', transitionPhase: '' });
      }
    },
    deactivatePanel() {
      this.flushPendingDeactivate();
      const panel = this.visiblePanel;
      this.visiblePanel = null;
      panel?.onHide?.();
    },
    selectFromDock(event) { if (this.shellVisible) this.selectShellTab(event.detail.index); },
    selectShellTab(index, { animate = true } = {}) {
      if (!routes[index] || index === this.data.active) return;
      const from = this.data.active;
      this.composePending = index === 0 && this.composePending;
      const dock = this.selectComponent('#shell-dock');
      dock?.selectTab(index, from);

      // 连续切页打断旧过渡时，先清理旧定时并结束上一个已退场面板。
      if (this._transitionTimer != null) {
        clearTimeout(this._transitionTimer);
        this._transitionTimer = null;
      }
      this.flushPendingDeactivate();

      const leaving = this.visiblePanel;
      this.visiblePanel = null;
      if (leaving) this.pendingDeactivate = leaving;

      const shouldAnimate = Boolean(animate && this.shellVisible);
      const transitionDir = shouldAnimate ? (index > from ? 'forward' : 'backward') : '';
      const transitionPhase = shouldAnimate ? (this._transitionPhase = this._transitionPhase === 'a' ? 'b' : 'a') : '';
      const token = this._transitionToken = (this._transitionToken || 0) + 1;
      const paint = this.pendingPaint = {};
      const firstEntry = !this.data.visited[index];
      this._afterTransition = shouldAnimate ? new Map() : null;

      // 原页与新页在单次 setData 中同步启动 25vw 方向性渐消/渐显过渡；
      // 过渡期间保留原页视频，待 290ms 动画结束并落帧后再清理。
      this.setData({
        active: index,
        ...(firstEntry ? { ['visited[' + index + ']']: true } : {}),
        exiting: shouldAnimate ? from : -1,
        transitionDir,
        transitionPhase,
      }, () => {
        if (this.pendingPaint === paint) {
          this.pendingPaint = null;
          this.activatePanel();
        }
        if (this._transitionToken !== token) return;
        if (!shouldAnimate) {
          if (leaving && this.pendingDeactivate === leaving) this.flushPendingDeactivate();
          return;
        }
        this._transitionTimer = setTimeout(() => {
          this._transitionTimer = null;
          if (this._transitionToken !== token) return;
          this.setData({
            exiting: -1,
            transitionDir: '',
            transitionPhase: '',
          }, () => {
            if (this._transitionToken !== token) return;
            if (leaving && this.pendingDeactivate === leaving) this.flushPendingDeactivate();
            const tasks = this._afterTransition;
            this._afterTransition = null;
            for (const run of tasks.values()) {
              if (this._transitionToken !== token || !this.shellVisible) break;
              run();
            }
          });
        }, TAB_TRANSITION_SETTLE_MS);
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
