const users = require('./services/user');

App({
  showGlassToast({ title, duration = 1500 } = {}) {
    const page = getCurrentPages().slice(-1)[0];
    if (!page || !title) return;
    const toast = page.selectComponent('#glass-toast');
    const message = { title: String(title), duration: Number.isFinite(duration) && duration >= 0 ? duration : 1500 };
    if (!toast) {
      // A page can post a notification from onLoad before the host is attached.
      page._pendingGlassToast = message;
      return;
    }
    delete page._pendingGlassToast;
    toast.show(message);
  },
  onLaunch: function () {
    this.globalData = {
      // env 参数说明：
      // env 参数决定接下来小程序发起的云开发调用（wx.cloud.xxx）会请求到哪个云环境的资源
      // 此处请填入环境 ID, 环境 ID 可在微信开发者工具右上顶部工具栏点击云开发按钮打开获取
      env: "campus-social-dev-d3dmcsfefdcae4",
      currentUser: null,
    };
    if (!wx.cloud) {
      console.error("请使用 2.2.3 或以上的基础库以使用云能力");
    } else {
      wx.cloud.init({
        env: this.globalData.env,
        traceUser: true,
      });
    }
    users.startSessionValidation().catch(() => {});
  },
  onShow() {
    if (!wx.cloud) return;
    users.restore({ force: true }).catch(error => {
      if (!['SECURITY_REAUTH_REQUIRED', 'ACCOUNT_DISABLED', 'INVALID_ROLE'].includes(error.code)) return;
      const top = getCurrentPages().slice(-1)[0];
      if (top && top.route !== 'pages/home/index' && !top.route.startsWith('pages/login/')) {
        wx.reLaunch({ url: '/pages/home/index' });
      }
    });
  },
});
