const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const square = require('../../services/square');
const postActions = require('../../utils/post-actions');
const gate = require('../../utils/login-gate');
const { postPreview } = require('../../utils/post-view');
const { describeUser } = require('../../utils/user-role');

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
    schoolId: '',
    folderName: '收藏夹',
    bookmarks: [],
    status: emptyStatus(),
    searchQuery: '',
    searchKeyword: '',
    searching: false,
    commentPostId: '',
    composerOpen: false,
    quoteOptions: null,
    postPopover: null,
  },
  onLoad(options = {}) {
    const folderId = decodeParam(options.id) || 'default';
    const schoolId = decodeParam(options.schoolId);
    let folderName = schoolId ? '' : decodeParam(options.name);
    const cached = square.cachedBookmarkFolders?.(schoolId);
    const matched = cached?.folders?.find(item => item.id === folderId);
    if (!folderName && matched?.name) folderName = matched.name;
    this.setData({
      folderId, schoolId,
      folderName: folderName || (folderId === 'default' || folderId === 'campus-default' ? '默认收藏夹' : '收藏夹'),
    });
    this.applyUser();
  },
  onShow() {
    this._visible = true;
    this._openingPost = false;
    this._openingAuthor = false;
    if (!this.applyUser()) return;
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
    if (this.data.status.loading) changes['status.loading'] = false;
    if (Object.keys(changes).length) this.setData(changes);
  },
  onUnload() {
    this._unloaded = true;
    this.onHide();
  },
  syncFolderMeta() {
    const cached = square.cachedBookmarkFolders?.(this.data.schoolId);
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
        ...(this.data.schoolId ? { folderName: '收藏夹' } : {}),
        bookmarks: [],
        status: emptyStatus(),
        composerOpen: false,
        composerMedia: null,
        searchQuery: '',
        searchKeyword: '',
        searching: false,
      });
    } else if (this.data.user !== user) {
      this.setData({ user });
    }
    if (!user && this._visible && !this._unloaded) this.back();
    return user;
  },
  onLoggedIn() {
    this.applyUser();
    this.load();
  },
  refreshFollowPresentation() {},
  interactionBlocked() {
    return Boolean(this.data.composerOpen || this.data.unfollowTarget || this.data.quoteOptions);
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
  clearFolderSearch() {
    if (this._unloaded) return;
    this._searchDraft = '';
    if (this.data.searchQuery) this.setData({ searchQuery: '' });
    return this.applyFolderSearch('');
  },
  inputFolderSearch(event) {
    if (this._unloaded || !this.data.user) return;
    const value = typeof event?.detail?.value === 'string' ? event.detail.value : '';
    this._searchDraft = value;
    if (value !== this.data.searchQuery) this.setData({ searchQuery: value });
    this.cancelFolderSearch();
    const keyword = normalizeKeyword(value);
    if (!keyword) return this.applyFolderSearch('');
    this._searchTimer = setTimeout(() => this.applyFolderSearch(keyword), SEARCH_DELAY_MS);
  },
  confirmFolderSearch(event) {
    if (this._unloaded || !this.data.user) return;
    const value = typeof event?.detail?.value === 'string' ? event.detail.value : '';
    this._searchDraft = value;
    if (value !== this.data.searchQuery) this.setData({ searchQuery: value });
    return this.applyFolderSearch(normalizeKeyword(value));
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
    const { schoolId } = this.data;
    if (schoolId) {
      const result = await square.listBookmarkedPosts({ cursor: '', folderId, schoolId });
      if (current() && result.folderName) this.setData({ folderName: result.folderName });
      return { rows: result.items, cursor: result.nextCursor, pageCount: 1, more: result.hasMore };
    }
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
    const { schoolId } = this.data;
    const schoolCurrent = () => {
      const viewer = users.getCachedUser();
      return !schoolId || describeUser(viewer).isStudent && viewer.schoolId === schoolId;
    };
    if (!schoolCurrent()) {
      this.setData({ folderName: '收藏夹', bookmarks: [],
        status: { ...emptyStatus(), error: '请使用已通过这所学校认证的账号查看' } });
      return;
    }
    if (this._request) return this._request;
    const session = this._session;
    const previous = this._page || {};
    const current = () => !this._unloaded && this._visible && this._request === task && users.searchSessionKey() === session && schoolCurrent();
    if (!schoolId && !append && !this._rows?.length) {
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
      fail: () => openTab({ url: '/pages/home/index', fail: () => { this._returning = false; } }),
    });
  },
});
