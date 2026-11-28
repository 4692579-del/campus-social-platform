const { DEFAULT_LAYOUT, readTabLayout, patchState } = require('../../utils/tab-page-layout');

Component({
  properties: {
    title: String,
    backLabel: { type: String, value: '返回' },
    backDisabled: Boolean,
    stackBackOnly: Boolean,
  },
  data: { ...DEFAULT_LAYOUT, hasPreviousPage: false },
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
      const { navTop, navButtonHeight, navHeight } = readTabLayout(wx);
      patchState(this, { navTop, navButtonHeight, navHeight });
    },
    onBack() { this.triggerEvent('back'); },
  },
});
