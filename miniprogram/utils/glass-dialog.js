function findDialog(host) {
  if (host && typeof host.selectComponent === 'function') {
    const own = host.selectComponent('#glass-dialog');
    if (own && typeof own.open === 'function') return own;
  }
  if (typeof getCurrentPages === 'function') {
    const pages = getCurrentPages();
    const top = pages[pages.length - 1];
    if (top && typeof top.selectComponent === 'function') {
      const pageDialog = top.selectComponent('#glass-dialog');
      if (pageDialog && typeof pageDialog.open === 'function') return pageDialog;
    }
  }
  return null;
}

function showGlassModal(host, options = {}) {
  const dialog = findDialog(host);
  if (dialog) return dialog.open(options);
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.showModal !== 'function') {
      resolve({ confirm: false, cancel: true });
      return;
    }
    wx.showModal({
      ...options,
      success: resolve,
      fail: reject,
    });
  });
}

module.exports = { showGlassModal, findDialog };
