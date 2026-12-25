const { readGlassMaterial } = require('../../utils/dock-transparency');

function inferTone(options = {}) {
  if (options.confirmTone) return options.confirmTone;
  const color = String(options.confirmColor || '').toLowerCase();
  if (color.includes('d84a4a') || color.includes('e44646') || color.includes('ed2452') || color.includes('ff3b30')) return 'danger';
  return color ? 'primary' : 'default';
}

// UiUi AlertView::measure uses the natural title width and 12pt margins.
let textContext;
function alertLayout(title, message, confirm, cancel, preferred) {
  let width = 320, context;
  try {
    const viewport = wx.getWindowInfo?.().windowWidth;
    if (viewport) width = Math.min(width, viewport - 16);
    context = textContext || wx.createOffscreenCanvas?.({ type: '2d', width: 1, height: 1 }).getContext('2d');
    if (context) textContext = context;
  } catch (_) { /* Older clients can still lay out CJK and Latin labels. */ }
  function measure(text, size, weight) {
    if (context?.measureText) {
      context.font = weight + ' ' + size + 'px sans-serif';
      const measured = context.measureText(text).width;
      if (measured > 0) return measured;
    }
    return Array.from(text).reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? .54 : 1), 0) * size;
  }
  function wraps(text, size, weight) {
    return !!text && (/\n/.test(text) || measure(text, size, weight) > width - 60);
  }
  const natural = [measure(confirm, 17, preferred ? 600 : 500), measure(cancel, 17, 500)];
  const row = !cancel || natural.every(n => Math.ceil(n) + 24 <= (width - 40) / 2);
  const room = (cancel && row ? (width - 40) / 2 : width - 32) - 24;
  function fit(text, n, weight) {
    const size = Math.max(17 * .58, Math.min(17, 17 * room / (n || 1)));
    if (n * size / 17 <= room + .01) return { text, size };
    const chars = Array.from(text);
    for (let i = Math.min(chars.length - 1, Math.ceil(room / size * 4)); i > 0; i--) {
      const short = chars.slice(0, Math.ceil(i / 2)).join('') + '…' + chars.slice(chars.length - Math.floor(i / 2)).join('');
      if (measure(short, size, weight) <= room) return { text: short, size };
    }
    return { text: '…', size };
  }
  return {
    layoutWidth: width,
    multiline: wraps(title, 17, message ? 600 : 400) || wraps(message, title ? 15 : 17, 400),
    row, confirmLabel: fit(confirm, natural[0], preferred ? 600 : 500), cancelLabel: fit(cancel, natural[1], 500),
  };
}

Component({
  properties: {
    notice: Boolean,
    keyboardInset: { type: Number, observer() {
      if (this.data.visible && !this.data.closing) this.measureAlert(++this._alertId);
    } },
  },
  data: {
    visible: false,
    closing: false,
    title: '',
    content: '',
    confirmText: '确定',
    cancelText: '取消',
    showCancel: true,
    confirmTone: 'default',
    glassStyle: '',
  },
  pageLifetimes: {
    resize() {
      if (!this.data.visible || this.data.closing) return;
      const { title, content, confirmText, showCancel, cancelText, confirmTone } = this.data;
      const id = ++this._alertId;
      const layout = alertLayout(title, content, confirmText, showCancel ? cancelText : '', confirmTone === 'primary');
      this.setData({ ...layout, bounds: null }, () => this.measureAlert(id));
    },
  },
  lifetimes: {
    detached() {
      this.cancelPending();
    },
  },
  methods: {
    stopEvent() {},
    cancelPending() {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
      const resolve = this._resolve;
      this._resolve = null;
      resolve?.({ confirm: false, cancel: true });
    },
    measureAlert(id) {
      if (!this.createSelectorQuery || !this.data.visible || id !== this._alertId) return;
      const query = this.createSelectorQuery();
      query.select('.glass-dialog-card').boundingClientRect();
      query.select('.glass-dialog-actions').boundingClientRect();
      query.select('.alert-confirm').boundingClientRect();
      query.select('.alert-cancel').boundingClientRect();
      query.select('.glass-dialog-title').fields({ computedStyle: ['height'] });
      query.select('.glass-dialog-desc').fields({ computedStyle: ['height'] });
      query.exec(([card, actions, confirm, cancel, title, message]) => {
        if (!this._resolve || id !== this._alertId || this.data.closing || !card?.width || !actions || !confirm || (this.data.showCancel && !cancel)) return;
        // Entry scale is centred on the card. Unscale the hit boxes once,
        // leaving subsequent drag updates entirely in the view layer.
        const scale = this.data.layoutWidth / card.width;
        const cx = card.left + card.width / 2, cy = card.top + card.height / 2;
        const box = rect => rect && ({
          left: cx + (rect.left - cx) * scale, top: cy + (rect.top - cy) * scale,
          width: rect.width * scale, height: rect.height * scale,
        });
        // Long, scrollable agreements use native tap hit-testing.
        const scrolls = actions.top + actions.height > card.top + card.height + 1;
        const patch = { bounds: scrolls ? null : { id, card: box(card), actions: box(actions), confirm: box(confirm), cancel: box(cancel) || null } };
        if (title?.height || message?.height) {
          const multiline = parseFloat(title?.height) > 23 || parseFloat(message?.height) > 23;
          if (multiline !== this.data.multiline) patch.multiline = multiline;
        }
        this.setData(patch);
      });
    },
    open(options = {}) {
      this.cancelPending();
      const showCancel = options.showCancel !== false;
      const title = options.title || '', content = options.content || '';
      const confirmText = options.confirmText || '确定', cancelText = options.cancelText || '取消';
      const confirmTone = inferTone(options);
      const id = this._alertId = (this._alertId || 0) + 1;
      const result = new Promise(resolve => { this._resolve = resolve; });
      this.setData({
        bounds: null, visible: true,
        closing: false,
        title, content, confirmText, cancelText, showCancel, confirmTone,
        ...alertLayout(title, content, confirmText, showCancel ? cancelText : '', confirmTone === 'primary'),
        dismissible: options.dismissible === true && showCancel,
        glassStyle: readGlassMaterial(wx),
      }, () => this.measureAlert(id));
      return result;
    },
    finish(confirmed) {
      if (!this.data.visible || this.data.closing) return;
      clearTimeout(this._closeTimer);
      const resolve = this._resolve;
      this.setData({ closing: true });
      this._closeTimer = setTimeout(() => {
        if (this._resolve !== resolve) return;
        this._closeTimer = null;
        this._resolve = null;
        this.setData({ visible: false, closing: false });
        resolve?.({ confirm: Boolean(confirmed), cancel: !confirmed });
      }, 404);
    },
    selectAction(event) {
      if (event.id === this._alertId && (event.confirm || this.data.showCancel)) this.finish(event.confirm);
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
