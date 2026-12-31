const { patchState } = require('./tab-page-layout');
const menuItems = [
  { key: 'profile', label: '个人资料', icon: 'menu-user' },
  { key: 'membership', label: '荟萃计划', icon: 'menu-crown' },
  { key: 'certification', label: '认证', icon: 'certification' },
  { key: 'friends', label: '萃友', icon: 'menu-users' },
  { key: 'history', label: '历史', icon: 'menu-history' },
  { key: 'creator', label: '创作者空间', icon: 'menu-creator' },
];

const utilityMenuItems = [
  { key: 'xiaocui', label: '关于小萃AI', icon: 'menu-xiaocui' },
  { key: 'settings', label: '设置', icon: 'settings' },
  { key: 'help', label: '帮助中心', icon: 'help-circle' },
];

function accountMenuRoutes(api, users, notify = options => getApp().showGlassToast(options)) {
  return {
    refreshAccountStats(user, square) {
      const session = users.searchSessionKey();
      const current = () => !this._unloaded && this._visible !== false && this.data.menuOpen && users.searchSessionKey() === session;
      const showLikes = stats => { if (stats && current()) patchState(this, { menuLikeCount:stats.receivedLikes }); };
      const showFollows = stats => { if (stats && current()) patchState(this, { followerCount:stats.followerCount, followingCount:stats.followingCount }); };
      showLikes(square.cachedOwnStats());
      showFollows(square.cachedFollowProfile(user.accountId));
      square.getOwnStats().then(showLikes).catch(() => {});
      if (user.accountId) square.getFollowProfile(user.accountId).then(showFollows).catch(() => {});
    },
    syncMenuDock(index, preparingReturn = false) {
      const bar = typeof this.getShellDock === 'function' && this.getShellDock();
      if (!bar || this._unloaded || (this._visible === false && !preparingReturn) || bar._switching) return;
      const values = { compact:Boolean(this.data.chromeCompact && !this.data.menuOpen), menuOpen:this.data.menuOpen, menuInstant:this.data.menuInstant,
        authBlocked:Boolean(this.interactionBlocked()), commentsOpen:false, composerOpen:false };
      if (typeof bar.syncFromPage === 'function' && !preparingReturn) bar.syncFromPage(index, values);
      else if (typeof bar.syncFromPage === 'function') patchState(bar, values);
      else patchState(bar, { ...values, selected:index });
    },
    closeMembership() {
      if (!this.data.membershipOpen) return;
      this.setData({ membershipOpen: false });
      this.syncNavigation();
    },
    openProfile() {
      if (this.interactionBlocked() || this.data.loading) return;
      if (!this.data.user) { this.openMenu(); return; }
      this.navigateFromMenu('/pages/profile/index', '个人主页打开失败，请重试');
    },
    navigateFromMenu(url, failureMessage) {
      if (this._menuNavigating || this._unloaded || this._visible === false) return;
      const navigation = this._menuNavigating = {
        ownerId: this.data.menuOpen ? this.data.user?._id : null,
        session: users.getSessionVersion(),
      };
      api.navigateTo({ url, fail: () => {
        if (this._menuNavigating !== navigation) return;
        this._menuNavigating = null;
        if (!this._unloaded && this._visible !== false) notify({ title: failureMessage });
      } });
    },
    canRestoreMenu(user) {
      const navigation = this._menuNavigating;
      return Boolean(navigation?.ownerId && navigation.ownerId === user?._id && navigation.session === users.getSessionVersion());
    },
    abandonMenuReturn() {
      if (this._unloaded || !this._menuNavigating) return;
      this._menuNavigating = null;
      if (!this.data.menuOpen) return;
      this.setData({ menuOpen: false, menuInstant: true });
      this.syncNavigation(true);
    },
    selectMenuItem(event) {
      if (this._menuNavigating || this.interactionBlocked() || this.data.loading) return;
      const item = [...menuItems, ...utilityMenuItems].find(entry => entry.key === event.currentTarget.dataset.key);
      if (!item) return;
      if (item.key === 'membership') {
        if (this.data.menuOpen && !this._unloaded && this._visible !== false) {
          this.setData({ membershipOpen: true });
          this.syncNavigation();
        }
        return;
      }
      if (item.key === 'xiaocui') { this.navigateFromMenu('/pages/xiaocui-about/index', '小萃AI页面打开失败，请重试'); return; }
      if (item.key === 'settings') { this.navigateFromMenu('/pages/settings/index', '设置页面打开失败，请重试'); return; }
      if (item.key === 'help') { this.navigateFromMenu('/pages/help-center/index', '帮助中心打开失败，请重试'); return; }
      if (item.key === 'profile') { this.openProfile(); return; }
      if (item.key === 'creator') {
        if (!this.data.user) { this.closeMenu(); this.openMenu(); return; }
        this.navigateFromMenu('/pages/creator/index', '创作者空间打开失败，请重试');
        return;
      }
      if (item.key === 'history') {
        if (!this.data.user) { this.closeMenu(); this.openMenu(); return; }
        this.navigateFromMenu('/pages/history/index', '历史页面打开失败，请重试');
        return;
      }
      if (item.key === 'certification') {
        if (!this.data.user) { this.closeMenu(); this.openMenu(); return; }
        if (this.data.user.role === 'admin') { notify({ title: '管理员账号无需学生认证' }); return; }
        this.navigateFromMenu('/pages/certification/index', '认证页面打开失败，请重试');
        return;
      }
      notify({ title: `${item.label}功能将在后续开放` });
    },
  };
}

module.exports = { menuItems, utilityMenuItems, accountMenuRoutes };
