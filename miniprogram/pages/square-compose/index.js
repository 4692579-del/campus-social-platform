const { openTab } = require('../../shell/navigation');
Page({
  closeComposer(event) {
    if (this._leaving) return;
    this._leaving = true;
    if (event.detail.published) openTab({ url: '/pages/home/index' });
    else wx.navigateBack({ fail: () => openTab({ url: '/pages/home/index' }) });
  },
});
