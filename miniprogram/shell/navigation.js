const routes = ['home', 'inbox', 'messages', 'search'].map(name => '/pages/' + name + '/index');

function openTab(options) {
  const index = routes.indexOf(options.url);
  const pages = getCurrentPages();
  const shellIndex = pages.findIndex(page => typeof page.selectShellTab === 'function');
  if (index < 0 || shellIndex < 0) return wx.reLaunch(options);
  const shell = pages[shellIndex];
  const delta = pages.length - 1 - shellIndex;
  if (!delta) {
    shell.selectShellTab(index);
    options.success?.();
    options.complete?.();
    return;
  }
  const request = shell.pendingTab = { index };
  wx.navigateBack({
    delta, success: options.success, complete: options.complete,
    fail(error) {
      if (shell.pendingTab === request) shell.pendingTab = null;
      options.fail?.(error);
    },
  });
}

module.exports = { routes, openTab };
