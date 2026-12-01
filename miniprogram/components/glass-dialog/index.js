const { readGlassMaterial } = require('../../utils/dock-transparency');

function inferTone(options = {}) {
  if (options.confirmTone) return options.confirmTone;
  const color = String(options.confirmColor || '').toLowerCase();
  if (color.includes('d84a4a') || color.includes('e44646') || color.includes('ed2452') || color.includes('ff3b30')) return 'danger';
  return 'primary';
}

Component({
  data: {
    visible: false,
    closing: false,
    title: '',
    content: '',
    confirmText: '确定',
    cancelText: '取消',
    showCancel: true,
    confirmTone: 'primary',
    dismissible: true,
    glassStyle: '',
  },
  lifetimes: {
    detached() {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
      if (this._resolve) {
        const resolve = this._resolve;
        this._resolve = null;
        resolve({ confirm: false, cancel: true });
      }
    },
  },
  methods: {
    stopEvent() {},
    open(options = {}) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
      if (this._resolve) {
        const prev = this._resolve;
        this._resolve = null;
        prev({ confirm: false, cancel: true });
      }
      const showCancel = options.showCancel !== false;
      this.setData({
        visible: true,
        closing: false,
        title: options.title || '',
        content: options.content || '',
        confirmText: options.confirmText || '确定',
        cancelText: options.cancelText || '取消',
        showCancel,
        confirmTone: inferTone(options),
        dismissible: options.dismissible !== false && showCancel,
        glassStyle: readGlassMaterial(wx),
      });
      return new Promise(resolve => {
        this._resolve = resolve;
      });
    },
    finish(confirmed) {
      if (!this.data.visible || this.data.closing) return;
      clearTimeout(this._closeTimer);
      const resolve = this._resolve;
      this._resolve = null;
      this.setData({ closing: true });
      this._closeTimer = setTimeout(() => {
        this._closeTimer = null;
        this.setData({ visible: false, closing: false });
        if (resolve) resolve({ confirm: Boolean(confirmed), cancel: !confirmed });
      }, 210);
    },
    onConfirm() {
      this.finish(true);
    },
    onCancel() {
      this.finish(false);
    },
    onBackdropTap() {
      if (this.data.dismissible) this.finish(false);
    },
  },
});
