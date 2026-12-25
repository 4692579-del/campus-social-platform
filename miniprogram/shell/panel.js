const { routes } = require('./navigation');

module.exports = function registerPanel(index, definition) {
  const { data, ...methods } = definition;
  Component({
    options: { styleIsolation: 'apply-shared' },
    properties: { shellActive: Boolean },
    data,
    lifetimes: {
      ready() { this.triggerEvent('panelready', { index }); },
      detached() {
        if (this.shell) this.onUnload?.();
        this.shell = null;
      },
    },
    methods: {
      ...methods,
      deferPanelTask(name, run) {
        return this.shell?.deferPanelTask(this, name, run);
      },
      connect(shell) {
        if (this.shell) return;
        this.shell = shell;
        this.route = routes[index].slice(1);
        this._visible = false;
        this.onLoad?.(shell.entryOptions || {});
      },
      getShellDock() {
        if (this.shell?.data.active !== index) return null;
        const dock = this.shell.selectComponent('#shell-dock');
        return dock && (dock.data.selected < 0 || dock.data.selected === index) ? dock : null;
      },
    },
  });
};
