const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const square = require('../../services/square');
const postActions = require('../../utils/post-actions');
const gate = require('../../utils/login-gate');
const { postPreview } = require('../../utils/post-view');
const { readGlassMaterial } = require('../../utils/dock-transparency');

const SEARCH_DELAY_MS = 220;
const emptyStatus = () => ({ ready: false, loading: false, more: false, error: '' });
const normalizeKeyword = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';

function matchesPost(row, keyword) {
  if (!keyword) return true;
  const fields = [row.title, row.fullContent || row.content, row.author?.nickname, row.author?.accountId, row.quote?.content];
  const accountId = row.author?.accountId;
  return fields.some(value => normalizeKeyword(value).includes(keyword)) ||
    (keyword.length > 1 && keyword[0] === '@' && typeof accountId === 'string' && accountId.includes(keyword.slice(1)));
}

function decodeParam(value) {
  if (!value) return '';
  try { return decodeURIComponent(value); } catch (_) { return String(value); }
}

Page({
  ...gate, ...postActions,
  data: {
    user: null,
    folderId: 'default',
    folderName: '收藏夹',
    bookmarks: [],
    status: emptyStatus(),
    searchOpen: false,
    searchFocus: false,
    searchKeyword: '',
    searching: false,
    searchGlassStyle: '',
    commentPostId: '',
    composerOpen: false,
    quoteOptions: null,
    postPopover: null,
    loginSheetOpen: false,
    loginLoading: false,
    loginError: '',
  },
  onLoad(options = {}) {
    const folderId = decodeParam(options.id) || 'default';
    let folderName = decodeParam(options.name) || '';
    const cached = square.cachedBookmarkFolders?.();
    const matched = cached?.folders?.find(item => item.id === folderId);
    if (!folderName && matched?.name) folderName = matched.name;
    this.setData({
      folderId,
      folderName: folderName || (folderId === 'default' ? '默认收藏夹' : '收藏夹'),
    });
    this.syncSearchGlass();
    this.applyUser();
  },
  onShow() {
    this._visible = true;
    this._openingPost = false;
    this._openingAuthor = false;
    this.syncSearchGlass();
    this.applyUser();
    this.syncFolderMeta();
    this.startPostUpdates();
    const keyword = normalizeKeyword(this._searchDraft);
    if (keyword !== this.data.searchKeyword) return this.applyFolderSearch(keyword);
    return this.data.searchKeyword ? this.searchLoadedPosts(false, true) : this.load();
  },
  onHide() {
    this._visible = false;
    this._request = null;
    this.cancelFolderSearch();
    this.stopPostUpdates();
    if (!this.commentsUsingNativeMedia()) this.closeComments();
    const changes = {};
    if (this.data.searchFocus) changes.searchFocus = false;
    if (this.data.status.loading) changes['status.loading'] = false;
    if (Object.keys(changes).length) this.setData(changes);
  },
  onUnload() {
    this._unloaded = true;
    this._authVersion = (this._authVersion || 0) + 1;
    this.onHide();
  },
  syncSearchGlass() {
    const searchGlassStyle = readGlassMaterial(wx);
    if (searchGlassStyle !== this.data.searchGlassStyle) this.setData({ searchGlassStyle });
  },
  syncFolderMeta() {
    const cached = square.cachedBookmarkFolders?.();
    const matched = cached?.folders?.find(item => item.id === this.data.folderId);
    if (matched?.name && matched.name !== this.data.folderName) {
      this.setData({ folderName: matched.name });
    }
  },
  applyUser() {
    const session = users.searchSessionKey();
    const user = users.getCachedUser();
    if (this._session !== session) {
      this.clearQuoteOptions();
      this._session = session;
      this._request = null;
      this._page = {};
      this._rows = [];
      this._searchDraft = '';
      this.cancelFolderSearch();
      this.closeComments();
      this.closePostPopover(true);
      this.closeUnfollowPrompt(true);
      this.setData({
        user,
        bookmarks: [],
        status: emptyStatus(),
        composerOpen: false,
        composerMedia: null,
        searchOpen: false,
        searchFocus: false,
        searchKeyword: '',
        searching: false,
      });
    } else if (this.data.user !== user) {
      this.setData({ user });
    }
    return user;
  },
  onLoggedIn() {
    this.applyUser();
    this.load();
  },
  cancelLogin() {
    gate.cancelLogin.call(this);
    this.applyUser();
  },
  refreshFollowPresentation() {},
  interactionBlocked() {
    return Boolean(this.data.loginSheetOpen || this.data.loginLoading || this.data.composerOpen || this.data.unfollowTarget || this.data.quoteOptions);
  },
  setStatus(changes) {
    const patch = {};
    for (const [key, value] of Object.entries(changes)) {
      if (this.data.status[key] !== value) patch[`status.${key}`] = value;
    }
    if (Object.keys(patch).length) this.setData(patch);
  },
  matchingRows(rows = this._rows || []) {
    return square.visiblePosts(rows).filter(row => matchesPost(row, this.data.searchKeyword));
  },
  showRows(rows) {
    this._rows = square.visiblePosts(rows);
    this.renderRows();
  },
  renderRows() {
    const items = this.matchingRows().map(row => postPreview(square.cachedPost(row._id) || row));
    if (JSON.stringify(this.data.bookmarks) !== JSON.stringify(items)) {
      this.setData({ bookmarks: items });
    }
  },
  openFolderSearch() {
    if (this._unloaded || this._visible === false || this.interactionBlocked()) return;
    if (!this.data.user) { this.requestLogin(); return; }
    if (!this.data.searchOpen) this.setData({ searchOpen: true, searchFocus: true });
  },
  closeFolderSearch() {
    if (!this.data.searchOpen) return;
    this._searchDraft = '';
    this.setData({ searchOpen: false, searchFocus: false });
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    return this.applyFolderSearch('');
  },
  blurFolderSearch() {
    if (this.data.searchFocus && !this._unloaded) this.setData({ searchFocus: false });
  },
  inputFolderSearch(event) {
    if (!this.data.searchOpen || this._unloaded) return;
    this._searchDraft = event.detail.value;
    this.cancelFolderSearch();
    const keyword = normalizeKeyword(this._searchDraft);
    if (!keyword) return this.applyFolderSearch('');
    this._searchTimer = setTimeout(() => this.applyFolderSearch(keyword), SEARCH_DELAY_MS);
  },
  confirmFolderSearch(event) {
    if (!this.data.searchOpen || this._unloaded) return;
    this._searchDraft = event.detail.value;
    return this.applyFolderSearch(normalizeKeyword(this._searchDraft));
  },
  cancelFolderSearch() {
    clearTimeout(this._searchTimer);
    this._searchRun = null;
    if (this.data.searching && !this._unloaded) this.setData({ searching: false });
  },
  applyFolderSearch(keyword) {
    this.cancelFolderSearch();
    if (this._unloaded || this._visible === false) return;
    if (keyword !== this.data.searchKeyword) {
      this.setData({ searchKeyword: keyword });
      this.renderRows();
    }
    if (keyword) return this.searchLoadedPosts();
  },
  searchLoadedPosts(append = false, refresh = false) {
    if (!this.data.user || !this.data.searchKeyword || this._unloaded || !this._visible) return;
    if (this._searchRun) return this._searchRun.promise;
    const run = this._searchRun = { session: this._session };
    const current = () => this._searchRun === run && this._visible && users.searchSessionKey() === run.session;
    const minimum = append ? this.matchingRows().length + 1 : 1;
    this.setData({ searching: true });
    run.promise = (async () => {
      if (this._request) await this._request;
      else if (refresh || !this.data.status.ready) await this.load();
      while (current() && this.data.status.more && !this.data.status.error && this.matchingRows().length < minimum) {
        await this.load(true);
      }
    })().finally(() => {
      if (current()) this.cancelFolderSearch();
    });
    return run.promise;
  },
  async fetchPage(previous, append, current) {
    const folderId = this.data.folderId || 'default';
    const rows = new Map(append ? (this._rows || []).map(row => [row._id, row]) : []);
    let cursor = append ? previous.cursor : '';
    let pageCount = append ? previous.pageCount : 0;
    const limit = append ? pageCount + 1 : Math.max(1, previous.pageCount || 0);
    let more;
    do {
      const result = await square.listBookmarkedPosts({ cursor, folderId });
      for (const row of result.items) if (!rows.has(row._id)) rows.set(row._id, row);
      cursor = result.nextCursor;
      more = result.hasMore;
      pageCount++;
    } while (current() && more && pageCount < limit);
    for (const row of (this._rows || [])) {
      if (this._bookmarkClicks?.has(row._id) && !rows.has(row._id)) rows.set(row._id, row);
    }
    const visible = square.visiblePosts([...rows.values()]).filter(row =>
      this._bookmarkClicks?.has(row._id) || (square.cachedPost(row._id)?.bookmarked ?? row.bookmarked));
    return { rows: visible, cursor, pageCount, more };
  },
  load(append = false) {
    const user = this.applyUser();
    if (!user || this._unloaded || this._visible === false) return;
    if (this._request) return this._request;
    const session = this._session;
    const previous = this._page || {};
    const current = () => !this._unloaded && this._visible && this._request === task && users.searchSessionKey() === session;
    if (!append && !this._rows?.length) {
      const saved = square.cachedHistoryPosts?.('bookmarks', this.data.folderId);
      if (saved?.length) this.showRows(saved);
    }
    this.setStatus({ loading: !this._rows?.length || append, error: '' });
    const task = Promise.resolve().then(async () => {
      if (!current()) return;
      const result = await this.fetchPage(previous, append, current);
      if (!current()) return;
      const { rows, ...page } = result;
      this._page = page;
      this.showRows(rows);
      this.setStatus({ ready: true, more: page.more });
    }).catch(error => {
      if (current()) {
        this._page = { ...previous, failedAppend: append };
        this.setStatus({ error: error.message || '收藏夹加载失败' });
      } else if (this._visible && !this._unloaded && users.searchSessionKey() !== session) {
        this.applyUser();
      }
    }).finally(() => {
      if (current()) this.setStatus({ loading: false });
      if (this._request === task) this._request = null;
    });
    this._request = task;
    return task;
  },
  async retry() {
    await this.load(this._page?.failedAppend === true);
    if (this.data.searchKeyword && !this.data.status.error) return this.searchLoadedPosts();
  },
  loadMore() {
    if (!this.data.status.more || this.data.status.error) return;
    return this.data.searchKeyword ? this.searchLoadedPosts(true) : this.load(true);
  },
  async reactPost(event) {
    const session = this._session, { id, kind } = event.detail;
    await postActions.reactPost.call(this, event);
    if (this._unloaded || !this._visible || session !== users.searchSessionKey()) return;
    const post = square.cachedPost(id);
    if (kind === 'bookmark') {
      if (!post || this._bookmarkClicks?.has(id)) return;
      if (!post.bookmarked) {
        this.showRows((this._rows || []).filter(row => row._id !== id));
      } else {
        this.showRows((this._rows || []).map(row => row._id === id ? post : row));
      }
      square.invalidateBookmarkFolders?.();
    }
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '' });
    if (event?.detail?.edited) {
      this._rows = (this._rows || []).map(row => square.cachedPost(row._id) || row);
      this.renderRows();
    }
  },
  back() {
    if (this._returning) return;
    this._returning = true;
    wx.navigateBack({
      fail: () => {
        this._returning = false;
        openTab({ url: '/pages/home/index' });
      },
    });
  },
});
