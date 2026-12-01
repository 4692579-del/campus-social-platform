const publishQueue = require('../../services/publish-queue');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const { REFILL } = require('../../utils/cui-refresh-drawing');

Component({
  properties: {
    top: { type: Number, value: 92 },
    anchored: { type: Boolean, value: false },
    suspended: { type: Boolean, value: false },
  },
  observers: {
    suspended(val) {
      if (!val) {
        this._lastCuiKey = '';
        this.syncCui(this.data.task);
      }
    },
  },
  data: {
    task: { visible: false, closing: false, status: 'idle', label: '', percent: 0, error: '', canRetry: false, startedAt: 0 },
    glassStyle: '',
  },
  lifetimes: {
    attached() {
      this._lastCuiKey = '';
      this.setData({ glassStyle: readGlassMaterial(wx) });
      this._unsub = publishQueue.subscribe(task => {
        this.setData({ task, glassStyle: readGlassMaterial(wx) }, () => this.syncCui(task));
      });
    },
    detached() {
      if (this._unsub) {
        this._unsub();
        this._unsub = null;
      }
    },
  },
  pageLifetimes: {
    show() {
      const task = publishQueue.snapshot();
      this._lastCuiKey = '';
      this.setData({ task, glassStyle: readGlassMaterial(wx) }, () => this.syncCui(task));
    },
  },
  methods: {
    onCuiReady() {
      this._lastCuiKey = '';
      this.syncCui(this.data.task);
    },
    syncCui(task) {
      if (!task || !task.visible) {
        this._lastCuiKey = '';
        return;
      }
      const cui = this.selectComponent('#pub-cui');
      if (!cui || typeof cui.setState !== 'function') return;
      if (task.closing) {
        this._lastCuiKey = 'closing';
        cui.setState({ phase: 'idle' });
        return;
      }
      const key = `${task.status}:${task.startedAt || 0}`;
      if (this._lastCuiKey === key) return;
      this._lastCuiKey = key;
      if (task.status === 'running') {
        cui.setState({ phase: 'loading', startedAt: task.startedAt || Date.now() });
      } else if (task.status === 'refilling') {
        cui.setState({ phase: 'refill', duration: REFILL });
      } else if (task.status === 'done') {
        cui.setState({ phase: 'idle' });
      } else if (task.status === 'error') {
        cui.setState({ phase: 'pulling', progress: 1 });
      }
    },
    onRetry() {
      publishQueue.retryCurrent();
    },
    onDismiss() {
      publishQueue.dismiss(false);
    },
  },
});
