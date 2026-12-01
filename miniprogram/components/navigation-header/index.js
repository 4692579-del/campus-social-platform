const { DEFAULT_LAYOUT, readTabLayout, patchState } = require('../../utils/tab-page-layout');

Component({
  options: { multipleSlots: true },
  properties: {
    title: String,
    titleHidden: Boolean,
    theme: String,
    hasAccessory: Boolean,
    backLabel: { type: String, value: '返回' },
    backDisabled: Boolean,
    stackBackOnly: Boolean,
  },
  data: { ...DEFAULT_LAYOUT, hasPreviousPage: false, accessoryRight: 0 },
  lifetimes: {
    attached() {
      this.updateLayout();
      if (this.data.stackBackOnly) this.setData({ hasPreviousPage: getCurrentPages().length > 1 });
    },
  },
  pageLifetimes: {
    resize() { this.updateLayout(); },
  },
  methods: {
    updateLayout() {
      const { navTop, navButtonHeight, navHeight, windowWidth } = readTabLayout(wx);
      const layout = { navTop, navButtonHeight, navHeight };
      if (this.data.hasAccessory) {
        let left;
        try { left = wx.getMenuButtonBoundingClientRect().left; } catch (_) { /* 沿用样式中的默认留白。 */ }
        layout.accessoryRight = left > 0 && left < windowWidth ? windowWidth - left : 0;
      }
      patchState(this, layout);
    },
    onBack() { this.triggerEvent('back'); },
  },
});
