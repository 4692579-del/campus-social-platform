const { readGlassMaterial } = require('../../utils/dock-transparency');

Component({
  data: { visible: false, closing: false, title: '', bottom: 0, glassStyle: '' },
  lifetimes: {
    attached() { this.watchKeyboard(); },
    ready() {
      const page = getCurrentPages().slice(-1)[0];
      if (page?._pendingGlassToast && page.selectComponent('#glass-toast') === this) {
        const message = page._pendingGlassToast;
        delete page._pendingGlassToast;
        this.show(message);
      }
    },
    detached() { this.stopToast(true); },
  },
  pageLifetimes: {
    show() { this.watchKeyboard(); },
    hide() { this.stopToast(false); },
    resize() { this.updatePosition(); },
  },
  methods: {
    watchKeyboard() {
      if (this._keyboardListener) return;
      this._keyboardHeight = 0;
      this._window = wx.getWindowInfo();
      this._keyboardListener = ({ height }) => {
        this._keyboardHeight = Math.max(0, height || 0);
        this.updatePosition();
      };
      wx.onKeyboardHeightChange(this._keyboardListener);
    },
    bottomInset() {
      const info = wx.getWindowInfo();
      // Android may have already resized the viewport by part or all of the keyboard.
      if (info.windowWidth !== this._window.windowWidth || (!this._keyboardHeight && info.windowHeight > this._window.windowHeight)) {
        this._window = info;
      }
      const resized = Math.max(0, this._window.windowHeight - info.windowHeight);
      return Math.max(0, this._keyboardHeight - resized);
    },
    updatePosition() {
      if (!this._keyboardListener) return;
      const bottom = this.bottomInset();
      if (this.data.visible && this.data.bottom !== bottom) this.setData({ bottom });
    },
    show({ title, duration }) {
      if (!this._keyboardListener) return;
      clearTimeout(this._timer);
      const message = this._message = {};
      this.setData({ visible: true, closing: false, title, bottom: this.bottomInset(), glassStyle: readGlassMaterial(wx) });
      this._timer = setTimeout(() => {
        if (this._message !== message) return;
        this.setData({ closing: true });
        this._timer = setTimeout(() => {
          if (this._message !== message) return;
          this._message = null;
          this.setData({ visible: false, closing: false, title: '' });
        }, 210);
      }, duration);
    },
    stopToast(detached) {
      clearTimeout(this._timer);
      this._message = null;
      if (this._keyboardListener) wx.offKeyboardHeightChange(this._keyboardListener);
      this._keyboardListener = null;
      if (!detached && this.data.visible) this.setData({ visible: false, closing: false, title: '' });
    },
  },
});
