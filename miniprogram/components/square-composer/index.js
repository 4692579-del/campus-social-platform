const users = require('../../services/user');
const square = require('../../services/square');
const gate = require('../../utils/login-gate');
const { token } = require('../../utils/post-view');
const media = require('../../services/post-images');
const drafts = require('../../services/post-drafts');
const { declarations, declarationKey } = require('../../utils/content-declaration');
const { publishedMediaType, postMediaLimitError, MAX_POST_MEDIA, MAX_POST_VIDEOS, POST_MEDIA_LIMIT_MESSAGE } = require('../../utils/post-media');
const { emojiChoices, selectionOf, captureSelection, insertEmoji } = require('../../utils/emoji-input');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const { campusSchool, campusSections, campusCategoryCenters } = require('../../utils/campus');
const { publicationBusiness } = require('../../utils/campus-business');
const { layoutFromSizes, cachedSize, postContentWidth } = require('../../utils/post-image-layout');
const {
  MIN_POLL_OPTIONS,
  MAX_POLL_OPTIONS,
  MAX_POLL_OPTION_LENGTH,
  DEFAULT_POLL_MINUTES,
  POLL_DAYS,
  POLL_HOURS,
  POLL_MINUTES,
  clampPollDuration,
  splitPollDuration,
  formatPollDuration,
  normalizePollOption,
  validatePollDraft,
} = require('../../utils/poll');
const publishQueue = require('../../services/publish-queue');
const POLL_MOTION_MS = 240;
const { popoverSurface, SOURCE_RETURN_MS: SETTINGS_MENU_CLOSE_MS } = require('../../utils/post-popover');
const SETTINGS_SHEET_CLOSE_MS = 260;
const KEYBOARD_MOTION_MS = 250;
const KEYBOARD_RESIZE_GRACE_MS = 400;
const MEDIA_ENTER_DELAY_MS = 60;
const MEDIA_ENTER_STAGGER_MS = 45;
const MEDIA_ENTER_CLEAR_MS = 560;
const MEDIA_LEAVE_MS = 240;
const initialDestination = { publishScope: 'square', campusSection: '', campusAvailable: false, campusEditorLines: 1,
  campusStrip: null, destinationLocked: false };

Component({
  // 正文是纯逻辑数据；只有 nativeContent 用于显式修正原生输入框。
  options: { pureDataPattern: /^content$/ },
  properties: { initialQuote: Object, quoteOwnerId: String, initialEdit: Object, editOwnerId: String, initialMedia: Object, initialCampus: Boolean, initialCategory: String, draftId: String, draftOwnerId: String, largeTopCorners: Boolean },
  data: { entryFinished: false, editorReady: false, user: null, editingPostId: '', content: '', nativeContent: '', images: [], mediaGalleryWidth: 100, mediaGalleryHeight: 441, mediaOverflows: false, mediaFrames: [], mediaViewItems: [], mediaStripLeaving: false, mediaLimitError: '', count: 0, remainingCount: 150, countWarning: false, countProgress: 0, limitHintVisible: false, canPublish: false, publishing: false, publishingVideo: false, savingDraft: false, choosingImages: false, uploadDone: 0, uploadTotal: 0, error: '',
    optimizing: false, canOptimize: false, canUndoOptimization: false, optimizeError: '', noticeOrder: [], optimizeHelpUsed: false, optimizeHelpVisible: false,
    viewportHeight: 812, sheetTop: 104, settingsMaxHeight: 692, eventHeight: 250, settingsRowHeight: 89, keyboardHeight: 0, keyboardMotionMs: KEYBOARD_MOTION_MS, editorFocused: false, editorFocusRequested: false, closing: false,
    panel: '', settingsMenuClosing: false, settingsSheetClosing: false, settingsCustomized: false, exitConfirmVisible: false, replyAudience: 'anyone', viewAudience: 'anyone', declaration: 'none',
    menuGlassStyle: '',
    ...initialDestination, campusSections, campusBusinessDraft: {}, campusBusinessSetupRequired: false,
    audiences: [{ key: 'anyone', label: '任何人' }, { key: 'friends', label: '我的萃友' },
      { key: 'followers', label: '我的粉丝' }, { key: 'following', label: '我的关注' }],
    declarationOptions: declarations,
    quotePostId: '', quote: null, quoteReady: false, quoteLoading: false, quoteError: '',
    pollActive: false, pollMounted: false, pollClosing: false, pollOptions: [], pollActiveCount: 0, pollFocusedKey: '',
    pollDurationMinutes: DEFAULT_POLL_MINUTES, pollDurationText: formatPollDuration(DEFAULT_POLL_MINUTES),
    pollPickerValue: [1, 0, 0],
    pollDurationRange: [
      POLL_DAYS.map(n => `${n} 天`),
      POLL_HOURS.map(n => `${n} 小时`),
      POLL_MINUTES.map(n => `${n} 分钟`),
    ],
    pollError: '', editingHasPoll: false,
    emojiOpen: false, emojiChoices, editorCursor: -1 },
  observers: {
    // 两种 textarea 的 auto-height 固定，仅在切换原生节点时同步当前输入。
    'publishScope, quotePostId, images, mediaViewItems, pollMounted, editorReady'() {
      const d = this.data;
      const compact = Boolean(d.publishScope === 'campus' || d.quotePostId || d.images.length || d.mediaViewItems.length || d.pollMounted);
      const mode = d.editorReady ? (compact ? 'compact' : 'full') : '';
      if (mode === this._editorMode) return;
      this._editorMode = mode;
      if (mode && d.nativeContent !== d.content) this.setData({ nativeContent: d.content });
    },
  },
  lifetimes: {
    attached() { this.measure(); return this.initialize(); },
    // 在首轮布局完成后才创建进场动画，避免初始高度过渡和原生编辑器挂载吃掉开头。
    ready() {
      if (this._unloaded || this._closing) return;
      this.setData({ sheetReady: true }, () => {
        if (this._unloaded || this._closing || this.data.entryFinished) return;
        // Fallback when reduced motion or interruption skips transitionend.
        this._entryTimer = setTimeout(() => this.finishEntry(), 320);
      });
    },
    detached() {
      this.cancelOptimization();
      this._editorFocusUntil = 0;
      this._unloaded = true;
      clearTimeout(this._entryTimer);
      this.clearMediaMotionTimers();
      this.clearPollMotionTimers();
      this._mediaSizes?.clear();
      clearTimeout(this._exitTimer);
      clearTimeout(this._closeTimer);
      clearTimeout(this._limitHintTimer);
      this.resetSettingsClose();
    },
  },
  pageLifetimes: {
    resize() { this.measure(); this._campusOptionsMeasure = null; this.measureCampusOptions(); },
    hide() {
      this._pageHidden = true;
      clearTimeout(this._exitTimer);
      if (this.data.exitConfirmClosing) this.setData({ exitConfirmClosing: false });
      this.finishEntry();
      this._campusOptionsMeasure = null;
      this.closeEmoji();
      this._editorFocusUntil = 0;
      this.cancelOptimization();
      this.hideLimitHint();
      this.closeOptimizeHelp();
      this.flushMediaMotion();
      this.flushPollMotion();
      if (this.data.panel === 'settings' || this.data.panel === 'destination' || this.data.panel === 'event' || this.data.settingsSheetClosing) this.finishPanelClose();
      this.setData({ keyboardHeight: 0, editorFocused: false, editorFocusRequested: false });
    },
    show() {
      if (this._unloaded) return;
      this._pageHidden = false;
      const current = users.getCachedUser();
      if ((current && current._id) !== (this.data.user && this.data.user._id)) {
        if (!current && this.data.panel) this.finishPanelClose();
        this._quoteSequence = (this._quoteSequence || 0) + 1;
        if (!current) { this._activeDraft = null; this._savedQuoteId = ''; this.setData({ quotePostId: '', quote: null, quoteReady: false, quoteLoading: false, quoteError: '' }); }
        this.hideLimitHint();
        if (current) this.onLoggedIn(current);
        else { this.cancelOptimization(); this.clearMediaMotionTimers(); this.clearPollMotionTimers(); this._editorOwnerId = null; this._savedContent = ''; this._savedImages = []; this._savedDeclaration = 'none'; this._savedPoll = ''; this._optimizedOriginal = null; this._mediaSizes?.clear(); this._campusSchoolId = ''; this.setData({ ...initialDestination, editorReady: false, user: null, content: '', nativeContent: '', images: [], ...this.mediaLayoutState([]), ...this.emptyPollState(), editingHasPoll: false, mediaLimitError: '', declaration: 'none', replyAudience: 'anyone', viewAudience: 'anyone', settingsCustomized: false, count: 0, remainingCount: 150, countWarning: false, countProgress: 0, canPublish: false, canOptimize: false, canUndoOptimization: false, optimizeError: '', noticeOrder: [], panel: '', exitConfirmVisible: false }); this.requestLogin(); }
      } else if (this.data.publishScope === 'campus' && this.campusSchool(current) !== this._campusSchoolId) {
        this.setData({ campusSection: '', campusBusinessDraft: {}, campusAvailable: false, canPublish: false });
        this.finishClose();
      } else {
        this.measureCampusOptions();
      }
    },
  },
  methods: {
    ...gate,
    requestLogin() {
      const current = users.getCachedUser();
      if (current && (!this.data.user || current._id !== this.data.user._id)) { this.onLoggedIn(current); return; }
      gate.requestLogin.call(this);
    },
    measure() {
      if (this._unloaded || this._closing) return;
      try {
        const info = wx.getWindowInfo(), capsule = wx.getMenuButtonBoundingClientRect();
        const top = capsule && capsule.height > 0 ? capsule.top + capsule.height + 18 : (info.statusBarHeight || 0) + 66;
        const width = info.windowWidth || 375;
        // Android 可能先缩小窗口再通知键盘高度，保留完整高度，避免重复扣除键盘。
        const keyboardResize = this._layoutWidth === width && (this.data.editorFocused || this.data.editorFocusRequested || this.data.keyboardHeight || Date.now() < (this._editorFocusUntil || 0));
        const height = keyboardResize ? Math.max(info.windowHeight || 812, this.data.viewportHeight) : info.windowHeight || 812;
        this._layoutWidth = width;
        const safeBottom = info.safeArea ? (info.screenHeight || height) - info.safeArea.bottom : 0;
        const settingsMaxHeight = Math.max(0, height - top - Math.max(width * 18 / 750, safeBottom || 0));
        // 按内容撑高；短屏缩紧选项行，为标题、两组小标题、完成按钮及安全区留足空间。
        // 104rpx 标题、46rpx 分组间隔、140rpx 操作区，另留 12rpx 取整余量。
        const chromeRpx = 104 + 46 + 140 + 12;
        const settingsRowHeight = Math.min(89, Math.max(40, Math.floor(((settingsMaxHeight - 42) * 750 / width - chromeRpx) / 8)));
        const eventHeight = Math.min(250, Math.max(96, settingsMaxHeight - width * 244 / 750));
        const next = { viewportHeight: height, sheetTop: top, settingsMaxHeight, settingsRowHeight, eventHeight };
        const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => this.data[key] !== value));
        if (Object.keys(patch).length) this.setData(patch);
      } catch (error) { /* 旧设备保留默认安全位置。 */ }
    },
    async initialize() {
      const cached = users.getCachedUser();
      if (cached) return this.onLoggedIn(cached);
      try {
        const user = await users.restore({ force: false });
        if (this._unloaded || this._closing) return;
        if (user) return this.onLoggedIn(user);
        else this.requestLogin();
      } catch (error) { if (!this._unloaded && !this._closing) { this.setData({ error: error.message }); this.requestLogin(); } }
    },
    onLoggedIn(user) {
      const changed = this._editorOwnerId !== user._id;
      this._editorOwnerId = user._id;
      if (changed) {
        if (this.data.panel) this.finishPanelClose();
        this.closeEmoji(); this._editorSelection = null;
        this._quoteSequence = (this._quoteSequence || 0) + 1;
        this._activeDraft = null;
        this._savedQuoteId = '';
        this._savedCampusSection = '';
        this._savedCampusBusinessDraft = '{}';
        this._campusSchoolId = '';
        this._compactEditorLines = 1;
        this.setData({ ...initialDestination, campusBusinessDraft: {}, campusBusinessSetupRequired: false, editorReady: false, editingPostId: '', quotePostId: '', quote: null, quoteReady: false, quoteLoading: false, quoteError: '' });
        this.cancelOptimization(); this._optimizedOriginal = null;
        this.hideLimitHint();
        this._savedContent = '';
        this._savedDeclaration = 'none';
        this._savedPoll = '';
        this._savedImages = []; this._knownUploads = new Set(); this.clearMediaMotionTimers(); this.clearPollMotionTimers(); this._mediaSizes?.clear();
        this.setData({ images: [], ...this.mediaLayoutState([]), ...this.emptyPollState(), editingHasPoll: false, declaration: 'none', noticeOrder: [], optimizeHelpVisible: false });
        this.setContent(''); this._requestId = null;
        this.setData({ replyAudience: 'anyone', viewAudience: 'anyone', declaration: 'none', settingsCustomized: false, panel: '', exitConfirmVisible: false, error: '', optimizeError: '', canUndoOptimization: false });
      }
      this.setData({ user });
      if (!changed) return;
      const linkedQuote = this.data.quoteOwnerId === user._id ? this.data.initialQuote : null;
      const linkedEdit = this.data.editOwnerId === user._id ? this.data.initialEdit : null;
      const campusSource = linkedEdit?.scope === 'campus' || linkedQuote?.scope === 'campus' || this.data.initialMedia?.campus === true;
      if (this.data.initialCampus || campusSource) {
        this._campusSchoolId = this.campusSchool(user);
        if (!this._campusSchoolId) { this.finishClose(); return; }
        this.setData({ publishScope: 'campus', campusAvailable: true, destinationLocked: campusSource,
          campusSection: linkedEdit?.campusSection || linkedQuote?.campusSection || this.data.initialMedia?.category || this.data.initialCategory || '' }, () => this.measureCampusOptions());
      }
      const editSource = !this._initialEditUsed && this.data.editOwnerId === user._id && /^p_[a-f0-9]{40}$/.test(this.data.initialEdit?._id || '')
        ? (typeof square.cachedPost === 'function' && square.cachedPost(this.data.initialEdit._id) || this.data.initialEdit) : null;
      if (editSource) {
        this._initialEditUsed = true;
        const editContent = editSource.fullContent || editSource.content || '';
        const editDecl = declarationKey(editSource.declaration);
        const sourceImages = editSource.editableImages || editSource.images || [];
        const sourceMedia = editSource.editableMedia || editSource.media || [];
        const privatePreviews = new Map();
        if (editSource.scope === 'campus') {
          const urls = [...(editSource.images || []), ...(editSource.media || []).flatMap(item => [item.fileID, item.poster].filter(Boolean))];
          for (const url of urls) privatePreviews.set(url.split('?')[0].split('/').at(-1), url);
        }
        const preview = fileID => privatePreviews.get(fileID.split('/').at(-1)) || '';
        const editMedia = sourceMedia.length
          ? sourceMedia.map(item => item.type === 'video'
            ? { key: token(), path: preview(item.fileID), fileID: item.fileID, type: 'mp4', existing: true, width: item.width, height: item.height,
                ...(item.poster ? { poster: { fileID: item.poster, path: preview(item.poster), existing: true } } : {}) }
            : { key: token(), path: preview(item.fileID), fileID: item.fileID, type: 'jpg', existing: true })
          : sourceImages.map(fileID => ({ key: token(), path: preview(fileID), fileID, type: 'jpg', existing: true }));
        const editQuoteId = /^p_[a-f0-9]{40}$/.test(editSource.quotePostId || '') ? editSource.quotePostId : '';
        this._savedContent = editContent;
        this._savedImages = editMedia.map(image => image.fileID);
        this._savedDeclaration = editDecl;
        this._savedQuoteId = editQuoteId;
        this.setData({
          editingPostId: editSource._id,
          editingHasPoll: Boolean(editSource.poll),
          campusBusinessSetupRequired: editSource.scope === 'campus' && editSource.campusBusinessSetupRequired === true,
          destinationLocked: true,
          images: editMedia,
          ...this.mediaLayoutState(editMedia),
          declaration: editDecl,
          settingsCustomized: editDecl !== 'none',
          ...this.noticeState(false, editDecl),
          ...(editQuoteId ? { quotePostId: editQuoteId, quote: editSource.quote || { _id: editQuoteId, unavailable: true }, quoteReady: true, quoteLoading: false, quoteError: '' } : {}),
          editorReady: true,
        });
        this.setContent(editContent);
        return;
      }
      if (!this._initialDraftUsed && this.data.draftId && this.data.draftOwnerId === user._id) {
        this._initialDraftUsed = true;
        try {
          const draft = drafts.get(user._id, this.data.draftId, this._campusSchoolId);
          if (!draft) throw new Error('草稿已不存在');
          const businessDraft = draft.campusSection === 'events' ? draft.campusBusinessDraft || {} : {};
          if (this.data.publishScope === 'campus') this.setData({ campusSection: draft.campusSection || '', campusBusinessDraft: businessDraft, destinationLocked: true }, () => this.measureCampusOptions());
          const images = draft.images.map(image => ({ ...image, path: '' }));
          this._activeDraft = { id: draft.id, revision: draft.revision };
          this._savedImages = images.map(image => image.fileID);
          this._knownUploads = new Set(images.flatMap(image => [image.fileID, ...(image.poster ? [image.poster.fileID] : [])]));
          this._savedDeclaration = declarationKey(draft.declaration);
          this._savedCampusSection = draft.campusSection || '';
          this._savedCampusBusinessDraft = JSON.stringify(businessDraft);
          this._savedQuoteId = /^p_[a-f0-9]{40}$/.test(draft.quotePostId || '') ? draft.quotePostId : '';
          const draftPollState = !images.length && this.data.publishScope === 'square' && draft.poll?.enabled ? this.pollStateFromDraft(draft.poll) : this.emptyPollState();
          this._savedPoll = !images.length && this.data.publishScope === 'square' && draft.poll?.enabled ? JSON.stringify(draft.poll) : '';
          this.setData({ images, ...this.mediaLayoutState(images), ...draftPollState, declaration: this._savedDeclaration, settingsCustomized: this._savedDeclaration !== 'none', ...this.noticeState(false, this._savedDeclaration) });
          this._savedContent = draft.content;
          this._requestId = draft.requestId || token();
          this.setContent(draft.content);
        } catch (error) { this.setData({ error: '草稿读取失败，请返回后重试' }); }
      }
      const initialMedia = this.data.initialMedia;
      if (!this._initialMediaUsed && initialMedia?.ownerId === user._id && initialMedia.sessionVersion === users.getSessionVersion() && Array.isArray(initialMedia.items)) {
        this._initialMediaUsed = true;
        const images = initialMedia.items.map(item => {
          const key = token(), posterType = publishedMediaType(item.poster);
          return { key, sourceFileID: item.fileID, fileID: '', type: publishedMediaType(item.fileID),
            ...(item.type === 'video' && posterType && posterType !== 'mp4' ? { poster: { key: `${key}-poster`, sourceFileID: item.poster, type: posterType } } : {}) };
        });
        this.setData({ images, ...this.mediaLayoutState(images) });
        this.setContent(this.data.content);
      }
      let id = this._savedQuoteId, preview;
      if (!this._initialQuoteUsed && this.data.quoteOwnerId === user._id && /^p_[a-f0-9]{40}$/.test(this.data.initialQuote?._id || '')) {
        this._initialQuoteUsed = true; preview = this.data.initialQuote; id = preview._id;
        if (id !== this._savedQuoteId) this._requestId = token();
      }
      if (id) return this.attachQuote(id, preview);
      if (!this.data.editorReady) this.setData({ editorReady: true });
    },
    hasEditChanges(content = this.data.content, declaration = this.data.declaration, images = this.data.images, businessDraft = this.data.campusBusinessDraft) {
      if (!this.data.editingPostId) return true;
      const imageKeys = images.map(image => image.fileID || image.key);
      return content !== (this._savedContent || '') ||
        declaration !== (this._savedDeclaration || 'none') ||
        JSON.stringify(imageKeys) !== JSON.stringify(this._savedImages || []) ||
        this.data.campusBusinessSetupRequired && Object.keys(businessDraft).length > 0;
    },
    hasPublishableContent(content = this.data.content, declaration = this.data.declaration, images = this.data.images, businessDraft = this.data.campusBusinessDraft, pollActive = this.data.pollActive, pollOptions = this.data.pollOptions, pollDurationMinutes = this.data.pollDurationMinutes) {
      const count = Array.from(content).length;
      if (this.data.editingHasPoll && (!content.trim() || images.length > 0)) return false;
      if (pollActive) {
        if (this.data.publishScope !== 'square' || images.length > 0 || !content.trim() || count > 150) return false;
        const activeTexts = (pollOptions || []).filter(item => !item.leaving).map(item => item.value);
        const checked = validatePollDraft(activeTexts, pollDurationMinutes);
        return checked.valid && (!this.data.quotePostId || this.data.quoteReady) &&
          this.hasEditChanges(content, declaration, images, businessDraft);
      }
      return Boolean(content.trim() || images.length || this.data.quotePostId) &&
        !postMediaLimitError(images) && count <= 150 &&
        (!this.data.quotePostId || this.data.quoteReady) &&
        this.hasEditChanges(content, declaration, images, businessDraft);
    },
    refreshQuotePublish() {
      this.setData({ canPublish: this.hasPublishableContent() });
    },
    async attachQuote(id, preview) {
      const version = users.getSessionVersion(), owner = this._editorOwnerId, sequence = this._quoteSequence = (this._quoteSequence || 0) + 1;
      const cached = typeof square.cachedPost === 'function' && square.cachedPost(id) || preview;
      const current = () => !this._unloaded && !this._closing && sequence === this._quoteSequence && version === users.getSessionVersion() && owner === this._editorOwnerId;
      // 同一次渲染确定引用模式并首次挂载输入框，避免先创建满高编辑器再切成auto-height。
      this.setData({ editorReady: true, quotePostId: id, quote: cached ? { ...cached, content: cached.fullContent || cached.content } : { _id: id, loading: true }, quoteReady: Boolean(cached && !cached.unavailable), quoteLoading: true, quoteError: '' });
      this.refreshQuotePublish();
      try {
        const post = this.data.publishScope === 'campus' ? await square.detail(id, false, true) : await square.detail(id);
        if (!current()) return;
        this.setData({ quote: { ...post, content: post.fullContent || post.content }, quoteReady: true });
      } catch (error) {
        if (current()) {
          const gone = ['POST_NOT_FOUND', 'QUOTE_UNAVAILABLE'].includes(error.code);
          this.setData({ ...(!gone && cached && !cached.unavailable ? {} : { quote: { _id: id, unavailable: gone, failed: !gone }, quoteReady: false }),
            quoteError: error.message || '原动态读取失败，请重试' });
        }
      } finally { if (current()) { this.setData({ quoteLoading: false }); this.refreshQuotePublish(); } }
    },
    retryQuote() { if (this.data.quotePostId && !this.data.quoteLoading && !this.busy()) return this.attachQuote(this.data.quotePostId); },
    removeQuote() {
      if (this.busy()) return;
      this.cancelOptimization(); this._quoteSequence = (this._quoteSequence || 0) + 1; this._requestId = token();
      const patch = { quotePostId: '', quote: null, quoteReady: false, quoteLoading: false, quoteError: '', error: '' };
      if (!this.data.images.length && !this.data.mediaViewItems.length) {
        if (this.data.editorFocused) patch.editorFocusRequested = true;
        else if (this.data.keyboardHeight) {
          this.holdViewportDuringKeyboardClose(this.data.keyboardMotionMs);
          patch.keyboardHeight = 0;
          patch.editorFocusRequested = false;
        }
      }
      this.setData(patch);
      this.refreshQuotePublish();
    },
    noticeState(canOptimize = this.data.canOptimize, declaration = this.data.declaration) {
      const visible = { optimize: canOptimize, declaration: declaration !== 'none' };
      const noticeOrder = this.data.noticeOrder.filter(key => visible[key]);
      for (const key of ['optimize', 'declaration']) if (visible[key] && !noticeOrder.includes(key)) noticeOrder.push(key);
      return { noticeOrder };
    },
    setContent(content, cursor = -1, typing = false) {
      const changed = content !== this.data.content;
      if (changed) { this._editRevision = (this._editRevision || 0) + 1; this._optimizedOriginal = null; this._editorSelection = selectionOf(content, { cursor }); }
      const count = Array.from(content).length;
      const remainingCount = Math.max(0, 150 - count);
      const canOptimize = Boolean(content.trim() || this.data.images.some(image => image.type !== 'mp4' && !image.existing && !image.sourceFileID)) && count <= 150;
      // 普通输入由原生控件持有；显式清空或撤销回到上次绑定值时也要确保生效。
      if (!typing && changed && content === this.data.nativeContent) this.setData({ nativeContent: this.data.content });
      const next = { content, ...(!typing ? { nativeContent: content } : {}), mediaLimitError: postMediaLimitError(this.data.images), ...(cursor !== this.data.editorCursor ? { editorCursor: cursor } : {}), count, remainingCount, countWarning: remainingCount <= 20,
        ...(!canOptimize ? { optimizeHelpVisible: false } : {}),
        canOptimize, ...this.noticeState(canOptimize), ...(changed ? { canUndoOptimization: false, optimizeError: '' } : {}),
        countProgress: Math.min(360, Math.round(count * 360 / 150)), canPublish: this.hasPublishableContent(content) };
      if (next.noticeOrder.join() === this.data.noticeOrder.join()) delete next.noticeOrder;
      if (typing && this.data.error) next.error = '';
      const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== this.data[key]));
      if (Object.keys(patch).length) this.setData(patch);
    },
    onInput(event) {
      if (this._unloaded || this._closing || this.data.publishing || this.data.savingDraft || this.data.exitConfirmVisible) return;
      const characters = Array.from(event.detail.value);
      const content = characters.length > 150 ? characters.slice(0, 150).join('') : event.detail.value;
      if (content !== this.data.content) this.cancelOptimization();
      if (content !== this.data.content) this._requestId = token();
      // textarea 不采用 input 回调返回值，必须下发两次不同的 value 修正重复超限输入。
      if (characters.length > 150) this.setData({ nativeContent: event.detail.value, error: '' });
      this.setContent(content, this.data.editorCursor, characters.length <= 150);
      this._editorSelection = selectionOf(content, event.detail);
      if (characters.length >= 150) this.showLimitHint();
      else this.hideLimitHint();
      // 即使截断结果与上一次绑定值相同，也让原生输入框丢弃超出的粘贴/输入。
      return content;
    },
    closeEmoji() {
      this._emojiSession = null;
      if (this.data.emojiOpen) this.setData({ emojiOpen: false });
    },
    toggleEmoji() {
      if (this.busy() || this._pageHidden || !this.data.editorReady || !this.data.user || this.data.panel || this.data.exitConfirmVisible) return;
      if (users.getCachedUser()?._id !== this.data.user._id) return;
      if (this.data.emojiOpen) { this.closeEmoji(); return; }
      const ticket = this._emojiSession = { version: users.getSessionVersion() };
      const value = this.data.content, focused = this.data.editorFocused;
      captureSelection(wx, detail => {
        if (this._emojiSession === ticket && !ticket.picked && this.data.content === value && users.getSessionVersion() === ticket.version) {
          this._editorSelection = selectionOf(value, detail) || this._editorSelection;
        }
      }, focused);
      this.setData({ emojiOpen: true, editorFocused: false, editorFocusRequested: false });
    },
    chooseEmoji(event) {
      if (!this.data.emojiOpen || this.busy() || this._pageHidden || this._emojiSession?.version !== users.getSessionVersion()) return;
      const next = insertEmoji(this.data.content, event.currentTarget.dataset.emoji, this._editorSelection, 150);
      if (!next) return;
      if (next.limited) { this.showLimitHint(); return; }
      this.cancelOptimization();
      this._emojiSession.picked = true;
      this._requestId = token();
      this.hideLimitHint();
      this.setContent(next.value, next.cursor);
      this.setData({ error: '' });
    },
    cancelOptimization() {
      this._optimizationSequence = (this._optimizationSequence || 0) + 1;
      clearTimeout(this._optimizationTimer);
      if (this._finishOptimizationWait) { this._finishOptimizationWait(); this._finishOptimizationWait = null; }
      if (this.data.optimizing) this.setData({ optimizing: false });
    },
    showOptimizeHelp() {
      if (this.busy() || this.data.optimizing || !this.data.canOptimize || this.data.optimizeHelpUsed || this.data.panel || this.data.exitConfirmVisible) return;
      // 仅本次打开期间记忆，提示不请求模型、不保存草稿或改变原生焦点。
      this.setData({ optimizeHelpUsed: true, optimizeHelpVisible: true });
    },
    closeOptimizeHelp() {
      if (this.data.optimizeHelpVisible) this.setData({ optimizeHelpVisible: false });
    },
    async optimizeContent() {
      if (this.busy() || this.data.optimizing || !this.data.canOptimize || this.data.panel || this.data.exitConfirmVisible) return;
      const user = users.getCachedUser(), version = users.getSessionVersion();
      if (!user || !this.data.user || user._id !== this.data.user._id) { this.requestLogin(); return; }
      this.closeEmoji();
      this.setData({ optimizeHelpUsed: true, optimizeHelpVisible: false });
      const original = this.data.content, revision = this._editRevision;
      const sequence = this._optimizationSequence = (this._optimizationSequence || 0) + 1;
      const current = () => !this._unloaded && !this._closing && this._optimizationSequence === sequence && users.getSessionVersion() === version && this._editorOwnerId === user._id;
      this.hideLimitHint();
      this.setData({ optimizing: true, optimizeError: '' });
      const startedAt = Date.now();
      try {
        let result, failure;
        try {
          const images = this.data.images.some(image => image.type !== 'mp4' && !image.existing && !image.sourceFileID) ? await this.uploadSelectedImages(true) : [];
          if (!current() || revision !== this._editRevision) return;
          result = await square.optimizeContent(original, images);
        } catch (error) { failure = error; }
        if (!current() || revision !== this._editRevision) return;
        const remaining = 5000 - (Date.now() - startedAt);
        if (remaining > 0) await new Promise(resolve => {
          this._finishOptimizationWait = resolve;
          this._optimizationTimer = setTimeout(() => { this._finishOptimizationWait = null; resolve(); }, remaining);
        });
        if (!current() || revision !== this._editRevision || this.data.publishing || this.data.savingDraft || this.data.exitConfirmVisible) return;
        if (failure) throw failure;
        if (typeof result !== 'string' || !result.trim()) throw new Error('暂未生成优化内容，请重试');
        // 不经过用户输入事件：即使结果恰好150字，也不弹超限气泡。
        const content = Array.from(result).slice(0, 150).join('');
        this.hideLimitHint();
        this.setContent(content);
        this._requestId = token();
        this._optimizedOriginal = original;
        this.setData({ canUndoOptimization: content !== original, error: '' });
      } catch (error) {
        if (current() && revision === this._editRevision) this.setData({ optimizeError: error.message || '优化失败，已保留原文' });
      } finally { if (current()) this.setData({ optimizing: false }); }
    },
    undoOptimization() {
      if (this.busy() || this.data.optimizing || !this.data.canUndoOptimization || typeof this._optimizedOriginal !== 'string') return;
      const original = this._optimizedOriginal;
      this.hideLimitHint(); this.setContent(original); this._requestId = token();
      this.setData({ canUndoOptimization: false, optimizeError: '' });
    },
    showLimitHint() {
      clearTimeout(this._limitHintTimer);
      if (!this.data.limitHintVisible) this.setData({ limitHintVisible: true });
      this._limitHintTimer = setTimeout(() => {
        if (!this._unloaded && !this._closing) this.setData({ limitHintVisible: false });
      }, 2500);
    },
    hideLimitHint() {
      clearTimeout(this._limitHintTimer);
      if (this.data.limitHintVisible) this.setData({ limitHintVisible: false });
    },
    saveDraft() {
      const user = users.getCachedUser();
      if (!this.canSaveDestination() || !user || user._id !== this.data.user?._id || user._id !== this._editorOwnerId) return false;
      const { content, declaration, images, quotePostId } = this.data;
      const pollDraft = this.pollDraftSnapshot();
      try {
        const saved = drafts.save(user._id, this._activeDraft?.id, this._activeDraft?.revision, {
          content, declaration, images, quotePostId, requestId: this._requestId || (this._requestId = token()),
          ...(pollDraft ? { poll: pollDraft } : {}),
          ...(this.data.publishScope === 'campus' ? { campusSection: this.data.campusSection, campusBusinessDraft: this.data.campusBusinessDraft } : {}),
        }, this.draftSchool());
        if (!saved) return false;
        this._activeDraft = { id: saved.id, revision: saved.revision };
        this._savedContent = content;
        this._savedCampusSection = this.data.campusSection;
        this._savedCampusBusinessDraft = JSON.stringify(this.data.campusBusinessDraft);
        this._savedImages = images.map(image => image.fileID);
        this._savedDeclaration = declaration;
        this._savedQuoteId = quotePostId;
        this._savedPoll = pollDraft ? JSON.stringify(pollDraft) : '';
        this.discardUnusedUploads(user._id);
        return true;
      } catch (error) { return false; }
    },
    async saveAndClose() {
      if (this.busy() || !this.canSaveDestination()) return;
      if (!this.data.content.trim() && !this.data.images.length && !this.data.quotePostId && !this.data.pollActive) { getApp().showGlassToast({ title: '请先写点内容或选择图片、视频' }); return; }
      this.cancelOptimization();
      this.closeEmoji();
      this.setData({ savingDraft: true, error: '' });
      const version = users.getSessionVersion();
      try {
        if (this.data.images.length) await this.uploadSelectedImages();
        if (this._unloaded || version !== users.getSessionVersion()) return;
        if (!this.saveDraft()) throw new Error('草稿保存失败，请稍后重试');
        getApp().showGlassToast({ title: '已保存为草稿' });
        this.finishClose();
      } catch (error) { if (!this._unloaded && version === users.getSessionVersion()) this.setData({ error: error.message || '图片草稿保存失败，请重试' }); }
      finally { if (!this._unloaded) this.setData({ savingDraft: false }); }
    },
    busy() { return this._unloaded || this._closing || this.data.publishing || this.data.savingDraft || this.data.choosingImages; },
    async choosePostImages() {
      if (this.busy() || this.data.pollActive || this.data.editingHasPoll) return;
      if (!users.getCachedUser()) { this.requestLogin(); return; }
      const remaining = MAX_POST_MEDIA - this.data.images.length;
      const limitError = postMediaLimitError(this.data.images) || (remaining <= 0 ? POST_MEDIA_LIMIT_MESSAGE : '');
      if (limitError) { getApp().showGlassToast({ title: limitError }); return; }
      const remainingVideos = MAX_POST_VIDEOS - this.data.images.filter(item => item.type === 'mp4').length;
      this.cancelOptimization();
      this.closeEmoji();
      const version = users.getSessionVersion();
      this.setData({ choosingImages: true, editorFocused: false, editorFocusRequested: false, error: '' });
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
      try {
        const selected = await media.chooseImages(remaining, true, remainingVideos);
        if (this._unloaded || version !== users.getSessionVersion() || !selected.length) return;
        const images = [...this.data.images, ...selected];
        const error = postMediaLimitError(images);
        if (error) { this.setData({ error }); return; }
        const addedKeys = new Set(selected.map(item => item.key));
        this.clearMediaMotionTimers();
        this.setData({ images, ...this.mediaLayoutState(images, { addedKeys }) });
        this.scheduleEnterClear(addedKeys);
        this.imagesDidChange();
        this._requestId = token(); this.setContent(this.data.content);
      } catch (error) { if (!this._unloaded && version === users.getSessionVersion() && !/cancel/.test(error.errMsg || '')) this.setData({ error: error.message || '选择媒体失败，请检查相册或相机权限' }); }
      finally {
        if (!this._unloaded) {
          this.setData({ choosingImages: false });
          this.triggerEvent('resumenavigation');
        }
      }
    },
    removeImage(event) {
      if (this.busy()) return;
      const key = event?.currentTarget?.dataset?.key;
      const rawIndex = Number(event?.currentTarget?.dataset?.index);
      const index = key
        ? this.data.images.findIndex(item => item.key === key)
        : rawIndex;
      if (!Number.isInteger(index) || index < 0 || index >= this.data.images.length) return;
      const removed = this.data.images[index];
      const images = this.data.images.filter((image, at) => at !== index);
      const nextLayout = this.mediaLayoutState(images);
      const nextByKey = new Map(nextLayout.mediaViewItems.map(item => [item.key, item]));
      const previousView = this.data.mediaViewItems.length ? this.data.mediaViewItems : this.mediaLayoutState(this.data.images).mediaViewItems;
      const collapsingStrip = images.length === 0;
      let seenActive = false;
      const mediaViewItems = previousView
        .map(item => {
          if (item.key === removed.key) {
            return { ...item, entering: false, leaving: true, hasGap: false, ...(collapsingStrip ? {} : { widthRpx: 0 }) };
          }
          if (item.leaving) return { ...item, hasGap: false };
          const updated = nextByKey.get(item.key);
          if (!updated) return null;
          const hasGap = seenActive;
          seenActive = true;
          return { ...updated, hasGap, entering: false, leaving: false };
        })
        .filter(Boolean);
      this.setData({
        images,
        mediaGalleryWidth: nextLayout.mediaGalleryWidth,
        mediaGalleryHeight: collapsingStrip ? this.data.mediaGalleryHeight : nextLayout.mediaGalleryHeight,
        mediaOverflows: nextLayout.mediaOverflows,
        mediaFrames: nextLayout.mediaFrames,
        mediaViewItems,
        mediaStripLeaving: collapsingStrip,
      });
      this.scheduleLeavePrune(removed.key);
      this.imagesDidChange();
      this._requestId = token(); this.setContent(this.data.content);
    },
    clearMediaMotionTimers() {
      if (this._mediaEnterTimer) { clearTimeout(this._mediaEnterTimer); this._mediaEnterTimer = null; }
      if (this._mediaLeaveTimers) {
        for (const timer of this._mediaLeaveTimers.values()) clearTimeout(timer);
        this._mediaLeaveTimers.clear();
      }
    },
    flushMediaMotion() {
      this.clearMediaMotionTimers();
      if (this._unloaded) return;
      const hasTransient = this.data.mediaStripLeaving || this.data.mediaViewItems.some(item => item.entering || item.leaving);
      if (hasTransient) this.setData(this.mediaLayoutState(this.data.images));
    },
    scheduleEnterClear(addedKeys) {
      if (!addedKeys || !addedKeys.size) return;
      if (this._mediaEnterTimer) clearTimeout(this._mediaEnterTimer);
      this._mediaEnterTimer = setTimeout(() => {
        this._mediaEnterTimer = null;
        if (this._unloaded || !this.data.mediaViewItems.some(item => item.entering)) return;
        this.setData({
          mediaViewItems: this.data.mediaViewItems.map(item => (item.entering ? { ...item, entering: false } : item)),
        });
      }, MEDIA_ENTER_CLEAR_MS);
    },
    scheduleLeavePrune(removedKey) {
      if (!this._mediaLeaveTimers) this._mediaLeaveTimers = new Map();
      const prev = this._mediaLeaveTimers.get(removedKey);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        this._mediaLeaveTimers?.delete(removedKey);
        if (this._unloaded) return;
        if (this.data.images.some(item => item.key === removedKey)) return;
        const remaining = this.data.mediaViewItems.filter(item => item.key !== removedKey);
        if (!this.data.images.length && !remaining.some(item => item.leaving)) {
          const patch = { mediaViewItems: [], mediaStripLeaving: false, mediaGalleryHeight: 441, mediaOverflows: false };
          if (!this.data.quotePostId) {
            if (this.data.editorFocused) patch.editorFocusRequested = true;
            else if (this.data.keyboardHeight) {
              this.holdViewportDuringKeyboardClose(this.data.keyboardMotionMs);
              patch.keyboardHeight = 0;
              patch.editorFocusRequested = false;
            }
          }
          this.setData(patch);
        } else {
          this.setData({ mediaViewItems: remaining, ...(this.data.images.length ? { mediaStripLeaving: false } : {}) });
        }
      }, MEDIA_LEAVE_MS);
      this._mediaLeaveTimers.set(removedKey, timer);
    },
    mediaLayoutState(images = this.data.images, { addedKeys = null } = {}) {
      if (!images.length) {
        return { mediaGalleryWidth: 100, mediaGalleryHeight: 441, mediaOverflows: false, mediaFrames: [], mediaViewItems: [], mediaStripLeaving: false };
      }
      const sizes = this._mediaSizes || (this._mediaSizes = new Map());
      const dimensions = images.map(item => {
        const local = sizes.get(item.key);
        if (local) return local;
        if (item.width > 0 && item.height > 0) return { width: item.width, height: item.height };
        return cachedSize(item.sourceFileID || item.fileID || item.poster?.sourceFileID || item.poster?.fileID) || null;
      });
      const contentWidth = postContentWidth(false);
      const layout = layoutFromSizes(dimensions, false, contentWidth);
      const frames = layout.photoFrames || [];
      const singleWidthRpx = Math.max(1, Math.round(contentWidth * layout.galleryWidth) / 100);
      let newCount = 0;
      const mediaViewItems = images.map((item, index) => {
        const frame = frames[index];
        const widthRpx = frame ? frame.widthRpx : singleWidthRpx;
        const heightRpx = frame ? frame.height : layout.galleryHeight;
        const badge = item.type === 'mp4' ? '' : (frame ? frame.badge || '' : layout.singleBadge || '');
        const entering = Boolean(addedKeys && addedKeys.has(item.key));
        const enterDelayMs = entering ? MEDIA_ENTER_DELAY_MS + Math.min(newCount++ * MEDIA_ENTER_STAGGER_MS, 180) : 0;
        return { ...item, widthRpx, heightRpx, badge, hasGap: index > 0, entering, enterDelayMs, leaving: false };
      });
      return {
        mediaGalleryWidth: layout.galleryWidth,
        mediaGalleryHeight: layout.galleryHeight,
        mediaOverflows: Boolean(layout.mediaOverflows),
        mediaFrames: frames,
        mediaViewItems,
        mediaStripLeaving: false,
      };
    },
    onSelectedMediaLoad(event) {
      if (this._unloaded) return;
      const key = event?.currentTarget?.dataset?.key;
      const width = Number(event?.detail?.width), height = Number(event?.detail?.height);
      if (!key || !(width > 0 && height > 0)) return;
      const sizes = this._mediaSizes || (this._mediaSizes = new Map());
      const prev = sizes.get(key);
      if (prev && prev.width === width && prev.height === height) return;
      sizes.set(key, { width, height });
      if (!this.data.images.some(item => item.key === key)) return;
      const next = this.mediaLayoutState(this.data.images);
      const nextByKey = new Map(next.mediaViewItems.map(item => [item.key, item]));
      let seenActive = false;
      const mergedView = (this.data.mediaViewItems.length ? this.data.mediaViewItems : next.mediaViewItems)
        .map(item => {
          if (item.leaving) return { ...item, hasGap: false };
          const updated = nextByKey.get(item.key);
          if (!updated) return null;
          const hasGap = seenActive;
          seenActive = true;
          return { ...updated, hasGap, entering: item.entering, enterDelayMs: item.enterDelayMs, leaving: false };
        })
        .filter(Boolean);
      const patch = {
        mediaGalleryWidth: next.mediaGalleryWidth,
        mediaGalleryHeight: next.mediaGalleryHeight,
        mediaOverflows: next.mediaOverflows,
        mediaFrames: next.mediaFrames,
        mediaViewItems: mergedView,
      };
      if (patch.mediaGalleryWidth !== this.data.mediaGalleryWidth ||
          patch.mediaGalleryHeight !== this.data.mediaGalleryHeight ||
          patch.mediaOverflows !== this.data.mediaOverflows ||
          JSON.stringify(patch.mediaFrames) !== JSON.stringify(this.data.mediaFrames) ||
          JSON.stringify(patch.mediaViewItems) !== JSON.stringify(this.data.mediaViewItems)) {
        this.setData(patch);
      }
    },
    async previewSelectedImage(event) {
      const key = event?.currentTarget?.dataset?.key;
      const rawIndex = Number(event?.currentTarget?.dataset?.index);
      const index = key ? this.data.images.findIndex(item => item.key === key) : rawIndex;
      const files = this.data.images.map(image => image.path || image.sourceFileID || image.fileID), current = files[index];
      if (!current) return;
      try {
        if (this.data.images.some(image => image.type === 'mp4')) {
          await media.previewMedia(this.data.images.map((item, at) => ({ fileID: files[at], type: item.type === 'mp4' ? 'video' : 'image', poster: item.poster?.path || item.poster?.sourceFileID || item.poster?.fileID })), index);
        } else await media.previewImages(files, current);
      }
      catch (error) { if (!this._unloaded && error.code !== 'SESSION_CHANGED') getApp().showGlassToast({ title: error.message || '媒体预览失败' }); }
      finally { if (!this._unloaded) this.triggerEvent('resumenavigation'); }
    },
    imagesDidChange() {
      this.cancelOptimization();
      this._editRevision = (this._editRevision || 0) + 1;
      this._optimizedOriginal = null;
      this.setData({ canUndoOptimization: false, optimizeError: '' });
    },
    uploadSelectedImages(imagesOnly = false) {
      const version = users.getSessionVersion();
      const images = this.data.images.filter(image => !imagesOnly || (image.type !== 'mp4' && !image.existing && !image.sourceFileID));
      const allFiles = images.flatMap(image => [
        { ...image, ownerKey: image.key },
        ...(image.poster && !imagesOnly ? [{ ...image.poster, ownerKey: image.key, isPoster: true }] : []),
      ]);
      if (!allFiles.length) return Promise.resolve([]);
      const toUpload = [];
      const uploadPositions = [];
      allFiles.forEach((file, index) => {
        if (!file.existing) {
          toUpload.push(file);
          uploadPositions.push(index);
        }
      });
      const resolved = allFiles.map(file => file.fileID || '');
      const finalize = ids => allFiles.some(file => file.isPoster) ? ids.filter((fileID, index) => !allFiles[index].isPoster) : ids;
      if (!toUpload.length) return Promise.resolve(finalize(resolved));
      this.setData({ uploadDone: 0, uploadTotal: toUpload.length });
      const upload = imagesOnly ? media.uploadImages : media.uploadPostMedia;
      const uploaded = upload(toUpload, (index, fileID) => {
        if (this._unloaded || version !== users.getSessionVersion()) return;
        this._knownUploads = this._knownUploads || new Set(); this._knownUploads.add(fileID);
        // 上传期间允许继续编辑或删除图片，迟到结果不能写到已换位的下一张图。
        const target = toUpload[index];
        const at = this.data.images.findIndex(image => image.key === target.ownerKey);
        if (at >= 0) this.setData({ [`images[${at}].${target.isPoster ? 'poster.fileID' : 'fileID'}`]: fileID });
      }, (done, total) => {
        if (!this._unloaded && version === users.getSessionVersion()) this.setData({ uploadDone: done, uploadTotal: total });
      }, !imagesOnly);
      if (toUpload.length === allFiles.length) {
        return allFiles.some(file => file.isPoster) ? uploaded.then(ids => ids.filter((fileID, index) => !allFiles[index].isPoster)) : uploaded;
      }
      return uploaded.then(ids => {
        uploadPositions.forEach((pos, idx) => { resolved[pos] = ids[idx]; });
        return finalize(resolved);
      });
    },
    onSheetTransitionEnd(event) {
      if (event.target?.id !== 'compose-motion' || event.detail?.propertyName !== 'transform') return;
      if (this._closing) this.completeClose(event);
      else this.finishEntry();
    },
    finishEntry() {
      clearTimeout(this._entryTimer);
      if (!this._unloaded && !this._closing && !this.data.entryFinished) this.setData({ entryFinished: true });
    },
    activateEditor() {
      if (this._unloaded || this._closing || this._pageHidden || this.busy() || !this.data.user ||
          this.data.panel || this.data.exitConfirmVisible || users.getCachedUser()?._id !== this.data.user._id) return;
      this.finishEntry();
      this.focusEditor();
    },
    focusEditor() {
      if (!this.data.user || this.busy() || this.data.panel || this.data.exitConfirmVisible) return;
      this._editorFocusUntil = Date.now() + 1000;
      this.closeEmoji();
      if (!this.data.editorFocused && !this.data.editorFocusRequested) this.setData({ editorFocusRequested: true });
    },
    editorTouchStart() {
      if (this._unloaded || this._closing || !this.data.user || this.busy() || this.data.panel || this.data.exitConfirmVisible) return;
      // 系统可能先 resize 再发 focus；只记录这次真实触摸，不向原生控件下发聚焦。
      this._editorFocusUntil = Date.now() + 1000;
    },
    // 原生focus/临时blur只更新观测状态，不重新请求焦点或在键盘仍打开时主动取消。
    editorDidFocus(event) {
      if (this._unloaded || this._closing) return;
      this.closeEmoji();
      this._editorSelection = selectionOf(this.data.content, event?.detail) || this._editorSelection;
      this._editorFocusUntil = Date.now() + 1000;
      if (!this.data.editorFocused) this.setData({ editorFocused: true });
    },
    blurEditor(event) {
      if (this._unloaded || this._closing) return;
      if (event?.detail?.value === this.data.content) this._editorSelection = selectionOf(this.data.content, event.detail) || this._editorSelection;
      const patch = {};
      if (this.data.editorFocused) patch.editorFocused = false;
      if (!this.data.keyboardHeight && this.data.editorFocusRequested) patch.editorFocusRequested = false;
      if (Object.keys(patch).length) this.setData(patch);
    },
    keyboard(event) {
      if (this._unloaded || this._closing || this._pageHidden || this.data.panel || this.data.exitConfirmVisible) return;
      const keyboardHeight = Number(event.detail.height);
      if (!Number.isFinite(keyboardHeight) || keyboardHeight < 0 || keyboardHeight === this.data.keyboardHeight) return;
      const duration = Number(event.detail.duration);
      const durationMs = duration > 0 && duration <= 1 ? duration * 1000 : duration;
      const keyboardMotionMs = durationMs > 0 && durationMs <= 1000 ? durationMs : KEYBOARD_MOTION_MS;
      const patch = { keyboardHeight, keyboardMotionMs };
      if (!keyboardHeight) {
        this.holdViewportDuringKeyboardClose(keyboardMotionMs);
        if (this.data.editorFocusRequested) patch.editorFocusRequested = false;
      }
      this.setData(patch);
    },
    holdViewportDuringKeyboardClose(duration) {
      // 键盘高度归零时，窗口可能仍处在收起过程的缩小状态。
      this._editorFocusUntil = Date.now() + Math.max(KEYBOARD_RESIZE_GRACE_MS, duration);
    },
    openPanel(event) {
      if (this.busy() || this._pageHidden || this.data.settingsSheetClosing || this.data.exitConfirmVisible) return;
      const panel = event.currentTarget.dataset.panel;
      if (!['settings', 'options', 'declaration', 'destination', 'event'].includes(panel)) return;
      const activePanel = this.data.panel;
      const { field } = event.currentTarget.dataset;
      if (activePanel === 'event' || (panel === 'event' && (activePanel || !this.canPickEvent(field)))) return;
      if (activePanel === 'destination') {
        if (panel === activePanel) this.dismissPopover();
        return;
      }
      if (panel === 'destination' && (!this.data.user || activePanel || this.data.destinationLocked)) return;
      if (activePanel === 'settings') {
        this.dismissPopover(panel === 'settings' ? '' : panel);
        return;
      }
      if (panel === activePanel) return;
      this.closeOptimizeHelp();
      this.closeEmoji();
      if (this.data.keyboardHeight || this.data.editorFocused || this.data.editorFocusRequested) {
        this.holdViewportDuringKeyboardClose(this.data.keyboardMotionMs);
      }
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
      const patch = { panel, keyboardHeight: 0, editorFocused: false, editorFocusRequested: false, pollFocusedKey: '' };
      if (panel === 'event') {
        patch.menuGlassStyle = readGlassMaterial(wx);
        patch.eventField = field;
        patch.eventTitle = event.currentTarget.dataset.title;
        patch.eventDate = field.endsWith('Date');
      }
      if (panel === 'settings' || panel === 'destination') {
        patch.menuGlassStyle = readGlassMaterial(wx);
        const unit = (this._layoutWidth || 375) / 750;
        const [width, height, originX, originY] = (panel === 'settings' ? [284, 162, 108, 148] : [232, 214, 54, 21])
          .map(value => value * unit);
        patch.menuSurface = popoverSurface(wx, { width, height, originX, originY }, { height: 48 * unit });
        this._menuStartedAt = Date.now();
      }
      this.showPanel(patch);
    },
    showPanel(patch) {
      if (!['options', 'declaration', 'event'].includes(patch.panel)) return this.setData(patch);
      this.setData({ ...patch, settingsReady: false }, () => {
        if (!this._unloaded && this.data.panel === patch.panel && !this.data.settingsSheetClosing) this.setData({ settingsReady: true });
      });
    },
    dismissPopover(nextPanel = '') {
      this.animateSettingsClose({ settingsMenuClosing: true, 'menuSurface.interrupted': Date.now() - this._menuStartedAt < 240 }, SETTINGS_MENU_CLOSE_MS, () => {
        this.showPanel({ panel: nextPanel, settingsMenuClosing: false, menuSurface: null });
      });
    },
    campusSchool(user = users.getCachedUser()) {
      return user?._id === this.data.user?._id ? campusSchool(user) : '';
    },
    draftSchool() { return this.data.publishScope === 'campus' ? this._campusSchoolId : ''; },
    canSaveDestination() {
      return this.data.publishScope === 'square' || Boolean(this.draftSchool() && this.draftSchool() === this.campusSchool());
    },
    selectDestination(event) {
      const scope = event.currentTarget.dataset.key;
      if (this.busy() || this._pageHidden || this.data.panel !== 'destination' || this.data.settingsMenuClosing ||
          !['square', 'campus'].includes(scope)) return;
      if (scope === this.data.publishScope || this.data.destinationLocked || this.data.editingPostId || this.data.quotePostId || this._activeDraft) { this.dismissPopover(); return; }
      const schoolId = this.campusSchool();
      const sameSchool = Boolean(schoolId && schoolId === this._campusSchoolId);
      const campusSection = sameSchool ? this.data.campusSection : '';
      if (scope === 'campus') {
        if (this.data.pollActive) { getApp().showGlassToast({ title: '校园圈暂不支持投票，请先移除投票' }); this.dismissPopover(); return; }
        if (!schoolId) { getApp().showGlassToast({ title: '完成学校认证后，即可加入校园圈' }); return; }
        this._campusSchoolId = schoolId;
      }
      this._requestId = token();
      this._campusOptionsMeasure = null;
      this._campusCenters = null;
      this.setData({ publishScope: scope, campusSection, campusAvailable: Boolean(schoolId),
        ...(sameSchool ? {} : { campusBusinessDraft: {} }),
        campusStrip: null,
        campusEditorLines: this.data.quotePostId || this.data.images.length || this.data.mediaViewItems.length ? this._compactEditorLines || 1 : 1 },
      () => this.measureCampusOptions());
      this.dismissPopover();
    },
    campusOptionsVisible() {
      return !this._unloaded && !this._closing && !this._pageHidden &&
        this.data.publishScope === 'campus' && this.data.campusAvailable;
    },
    campusOptionTarget(key, animate) {
      const centers = this._campusCenters;
      return { left: centers.get(key) || 0, min: 0, max: centers.get(campusSections[campusSections.length - 1].key),
        edges: true, selected: animate, id: (this.data.campusStrip?.id || 0) + 1 };
    },
    measureCampusOptions(animate = false) {
      if (!this.campusOptionsVisible() || typeof this.createSelectorQuery !== 'function') return;
      if (this._campusOptionsMeasure) {
        if (animate) this._campusOptionsMeasure.animate = true;
        return;
      }
      const ticket = this._campusOptionsMeasure = { animate };
      const query = this.createSelectorQuery();
      query.select('.compose-campus-option-scroll').boundingClientRect();
      query.select('.compose-campus-options').boundingClientRect();
      query.selectAll('.compose-campus-options .compose-campus-option').boundingClientRect();
      query.exec(([viewport, row, buttons] = []) => {
        if (ticket !== this._campusOptionsMeasure) return;
        this._campusOptionsMeasure = null;
        if (!this.campusOptionsVisible()) return;
        this._campusCenters = campusCategoryCenters(campusSections, viewport, row, buttons);
        if (this._campusCenters) this.setData({ campusStrip: this.campusOptionTarget(this.data.campusSection, ticket.animate) });
      });
    },
    selectCampusSection(event) {
      const key = event.currentTarget.dataset.key;
      const schoolId = this.campusSchool();
      if (this.busy() || this._pageHidden || this.data.panel || this.data.exitConfirmVisible ||
          this.data.publishScope !== 'campus' || !schoolId || schoolId !== this._campusSchoolId ||
          this.data.editingPostId || !campusSections.some(section => section.key === key)) return;
      const patch = {};
      if (key !== this.data.campusSection) {
        this._requestId = token();
        patch.campusSection = key;
        patch.campusBusinessDraft = {};
      }
      if (this._campusCenters) patch.campusStrip = this.campusOptionTarget(key, true);
      if (patch.campusSection || patch.campusStrip) this.setData(patch);
      if (!this._campusCenters || this._campusOptionsMeasure) this.measureCampusOptions(true);
    },
    canPickEvent(field) {
      return !this.busy() && !this._pageHidden && !this.data.exitConfirmVisible &&
        (!this.data.editingPostId || this.data.campusBusinessSetupRequired) &&
        this.data.publishScope === 'campus' && this.canSaveDestination() &&
        this.data.campusSection === 'events' && ['startDate', 'startTime', 'endDate', 'endTime'].includes(field);
    },
    completePanel() {
      if (this.data.settingsSheetClosing) return;
      if (this.data.panel === 'event') {
        const field = this.data.eventField;
        const next = this.selectComponent('#event-wheel')?.confirm();
        if (!next || !this.canPickEvent(field)) return;
        this.applyEventValue(field, next);
      }
      this.closePanel();
    },
    setCampusBusinessField(event) {
      const { field } = event.currentTarget.dataset;
      if (!this.data.panel && this.canPickEvent(field)) this.applyEventValue(field, event.detail.value);
    },
    applyEventValue(field, next) {
      if (next === this.data.campusBusinessDraft[field]) return;
      this._requestId = token();
      const draft = { ...this.data.campusBusinessDraft, [field]: next };
      this.setData({ campusBusinessDraft: draft,
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, draft) });
    },
    onCompactEditorLines(event) {
      if (this._unloaded || this._closing || this._pageHidden) return;
      const lines = Math.min(5, Math.max(1, Number(event.detail?.lineCount) || 1));
      this._compactEditorLines = lines;
      if (this.data.publishScope === 'campus' && this.data.campusEditorLines !== lines) {
        this.setData({ campusEditorLines: lines });
      }
    },
    animateSettingsClose(patch, duration, finish) {
      if (this._settingsClose) return;
      const close = this._settingsClose = {};
      this.setData(patch, () => {
        if (this._settingsClose !== close) return;
        close.timer = setTimeout(() => {
          if (this._settingsClose !== close) return;
          this._settingsClose = null;
          finish();
        }, duration);
      });
    },
    resetSettingsClose() {
      clearTimeout(this._settingsClose?.timer);
      this._settingsClose = null;
    },
    closePanel() {
      if (this.data.panel === 'settings' || this.data.panel === 'destination') {
        this.dismissPopover();
        return;
      }
      if (!['options', 'declaration', 'event'].includes(this.data.panel)) return;
      this.animateSettingsClose({ settingsSheetClosing: true }, SETTINGS_SHEET_CLOSE_MS, () => this.finishPanelClose());
    },
    finishPanelClose() {
      this.resetSettingsClose();
      const { replyAudience, viewAudience, declaration } = this.data;
      const settingsCustomized = replyAudience !== 'anyone' || viewAudience !== 'anyone' || declaration !== 'none';
      this.setData({ panel: '', settingsMenuClosing: false, settingsSheetClosing: false, settingsCustomized });
    },
    selectAudience(event) {
      if (this.data.settingsSheetClosing) return;
      const value = event.currentTarget.dataset.key;
      if (this.data.audiences.some(item => item.key === value)) this.setData({ replyAudience: value });
    },
    selectViewAudience(event) {
      if (this.data.settingsSheetClosing) return;
      const value = event.currentTarget.dataset.key;
      if (this.data.audiences.some(item => item.key === value)) this.setData({ viewAudience: value });
    },
    selectDeclaration(event) {
      const declaration = event.currentTarget.dataset.key;
      if (this.busy() || this.data.settingsSheetClosing || this.data.declaration === declaration || !this.data.declarationOptions.some(item => item.key === declaration)) return;
      this._requestId = token();
      this.setData({ declaration, ...this.noticeState(this.data.canOptimize, declaration), canPublish: this.hasPublishableContent(this.data.content, declaration) });
    },
    finishClose(published = false, edited = false) {
      if (this._closing || this._unloaded) return;
      this.resetSettingsClose();
      this.cancelOptimization();
      this.closeEmoji();
      this.hideLimitHint();
      this._closing = true;
      clearTimeout(this._entryTimer);
      this._closeResult = { published, edited };
      this.setData({ closing: true, editorFocused: false, editorFocusRequested: false, panel: '', settingsMenuClosing: false, settingsSheetClosing: false, exitConfirmVisible: false }, () => {
        if (this._closeResult && !this._unloaded) this._closeTimer = setTimeout(() => this.completeClose(), 260);
      });
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    },
    completeClose(event) {
      if (!this._closeResult || this._unloaded || (event &&
        (event.target?.id !== 'compose-motion' || event.detail?.propertyName !== 'transform'))) return;
      const result = this._closeResult;
      this._closeResult = null;
      clearTimeout(this._closeTimer);
      this.triggerEvent('close', result);
    },
    publish() {
      if (this.busy() || !this.canSaveDestination() || !this.hasPublishableContent() || this.data.panel || this.data.exitConfirmVisible) return;
      if (this.data.publishScope === 'campus' && !campusSections.some(section => section.key === this.data.campusSection)) {
        getApp().showGlassToast({ title: '请先选择校园动态分类' });
        return;
      }
      let business;
      const setup = this.data.campusBusinessSetupRequired &&
        (this.data.initialEdit?.campusBusinessSetupRequested || Object.keys(this.data.campusBusinessDraft).length);
      if (this.data.publishScope === 'campus' && (!this.data.editingPostId || setup)) {
        try { business = publicationBusiness(this.data.campusSection, this.data.campusBusinessDraft); }
        catch (error) { getApp().showGlassToast({ title: error.message }); return; }
      }
      const user = users.getCachedUser(), version = users.getSessionVersion();
      if (!user || !this.data.user || user._id !== this.data.user._id) { this.requestLogin(); return; }
      this._requestId = this._requestId || token();
      const schoolId = this.draftSchool(), category = this.data.campusSection;
      const destination = schoolId ? { schoolId, category, ...(business ? { business } : {}) } : undefined;
      this.cancelOptimization();
      this.closeEmoji();
      const editingId = this.data.editingPostId;
      let pollPayload;
      if (!editingId && this.data.publishScope === 'square' && this.data.pollActive) {
        const activeTexts = this.data.pollOptions.filter(item => !item.leaving).map(item => item.value);
        const checkedPoll = validatePollDraft(activeTexts, this.data.pollDurationMinutes);
        if (!checkedPoll.valid) {
          getApp().showGlassToast({ title: checkedPoll.reason || '请完善投票选项' });
          return;
        }
        pollPayload = { options: checkedPoll.options, durationMinutes: checkedPoll.durationMinutes };
      }
      const job = publishQueue.enqueuePostPublish({
        userId: user._id,
        sessionVersion: version,
        editingId,
        ...(destination ? { destination } : {}),
        ...(pollPayload ? { poll: pollPayload } : {}),
        requestId: this._requestId,
        content: this.data.content,
        images: this.data.images,
        declaration: this.data.declaration,
        quotePostId: this.data.quotePostId,
        draftId: this._activeDraft?.id,
        draftRevision: this._activeDraft?.revision,
        knownUploads: this._knownUploads || [],
      });
      if (job === '') { getApp().showGlassToast({ title: '有内容正在发布，请稍后再试' }); return; }
      this._published = true;
      this.finishClose(false, false);
    },
    selectExitAction(event) {
      if (this.busy() || !this.data.exitConfirmVisible || this.data.exitConfirmClosing) return;
      const choice = event.currentTarget.dataset.choice;
      const version = users.getSessionVersion();
      this.setData({ exitConfirmClosing: true });
      this._exitTimer = setTimeout(() => {
        this._exitTimer = null;
        if (this._unloaded || this._pageHidden || !this.data.exitConfirmClosing) return;
        this.setData({ exitConfirmClosing: false });
        if (version !== users.getSessionVersion() || !this.data.exitConfirmVisible || this.busy()) return;
        if (choice === 'continueEditing') this.continueEditing();
        else if (choice === 'discardAndClose') this.discardAndClose();
        else if (choice === 'saveAndClose') this.saveAndClose();
      }, 404);
    },
    continueEditing() {
      if (this.busy() || !this.data.exitConfirmVisible) return;
      this.setData({ exitConfirmVisible: false, editorFocused: true, editorFocusRequested: true });
    },
    discardUnusedUploads(owner) {
      if (!this._knownUploads?.size) return;
      const files = [...this._knownUploads];
      Promise.resolve().then(() => {
        const uploads = drafts.unusedUploads(owner, files, this._campusSchoolId);
        if (uploads.length) return media.discardUploads(uploads);
      }).catch(() => {});
    },
    clearDraft() {
      const user = users.getCachedUser();
      if (!user || !this.data.user || user._id !== this.data.user._id || user._id !== this._editorOwnerId) return true;
      try {
        if (!drafts.remove(user._id, this._activeDraft?.id, this._activeDraft?.revision, this.draftSchool())) throw new Error();
        this._activeDraft = null;
        this._savedContent = '';
        this._requestId = null;
        this._savedImages = [];
        this._savedDeclaration = 'none';
        this._savedQuoteId = '';
        this._savedPoll = '';
        this.discardUnusedUploads(user._id);
        return true;
      } catch (error) {
        this.setData({ error: '草稿清除失败，请稍后重试' });
        return false;
      }
    },
    discardAndClose() {
      if (this.busy() || !this.data.exitConfirmVisible) return;
      if (!this.clearDraft()) return;
      this._quoteSequence = (this._quoteSequence || 0) + 1;
      this.setData({ quotePostId: '', quote: null, quoteReady: false, quoteLoading: false, quoteError: '' });
      this.clearMediaMotionTimers();
      this.clearPollMotionTimers();
      this.setData({ images: [], ...this.mediaLayoutState([]), ...this.emptyPollState(), error: '' });
      this.setContent('');
      this.finishClose();
    },
    emptyPollState() {
      return {
        pollActive: false,
        pollMounted: false,
        pollClosing: false,
        pollOptions: [],
        pollActiveCount: 0,
        pollFocusedKey: '',
        pollDurationMinutes: DEFAULT_POLL_MINUTES,
        pollDurationText: formatPollDuration(DEFAULT_POLL_MINUTES),
        pollPickerValue: [1, 0, 0],
        pollError: '',
      };
    },
    pollStateFromDraft(draftPoll) {
      const texts = Array.isArray(draftPoll?.options) ? draftPoll.options.slice(0, MAX_POLL_OPTIONS) : ['', ''];
      while (texts.length < MIN_POLL_OPTIONS) texts.push('');
      const options = texts.map(raw => {
        const value = Array.from(normalizePollOption(raw)).slice(0, MAX_POLL_OPTION_LENGTH).join('');
        return { key: token(), value, count: Array.from(value).length, entering: false, leaving: false };
      });
      const split = splitPollDuration(draftPoll?.durationMinutes);
      const checked = validatePollDraft(options.map(item => item.value), split.totalMinutes);
      return {
        pollActive: true,
        pollMounted: true,
        pollClosing: false,
        pollOptions: options,
        pollActiveCount: options.length,
        pollFocusedKey: '',
        pollDurationMinutes: split.totalMinutes,
        pollDurationText: formatPollDuration(split),
        pollPickerValue: [split.days, split.hours, split.minutes],
        pollError: checked.duplicate ? checked.reason : '',
      };
    },
    pollDraftSnapshot() {
      if (!this.data.pollActive || this.data.publishScope !== 'square') return null;
      const options = this.data.pollOptions.filter(item => !item.leaving).map(item => item.value);
      return { enabled: true, options, durationMinutes: this.data.pollDurationMinutes };
    },
    clearPollMotionTimers() {
      if (this._pollCloseTimer) { clearTimeout(this._pollCloseTimer); this._pollCloseTimer = null; }
      if (this._pollOptionTimers) {
        for (const timer of this._pollOptionTimers.values()) clearTimeout(timer);
        this._pollOptionTimers.clear();
      }
    },
    flushPollMotion() {
      this.clearPollMotionTimers();
      if (this._unloaded) return;
      if (this.data.pollClosing && !this.data.pollActive) {
        this.setData(this.emptyPollState());
        return;
      }
      if (this.data.pollOptions.some(item => item.entering || item.leaving)) {
        const remaining = this.data.pollOptions.filter(item => !item.leaving).map(item => ({ ...item, entering: false }));
        this.setData({ pollOptions: remaining, pollActiveCount: remaining.length });
      }
    },
    togglePoll() {
      if (this.busy() || this._pageHidden || !this.data.user || this.data.panel || this.data.exitConfirmVisible) return;
      if (this.data.publishScope !== 'square' || this.data.editingPostId) return;
      if (this.data.images.length || this.data.mediaViewItems.some(item => !item.leaving)) return;
      if (this.data.pollActive) {
        this.removePoll();
        return;
      }
      this.clearPollMotionTimers();
      this.closeEmoji();
      const options = [
        { key: token(), value: '', count: 0, entering: false, leaving: false },
        { key: token(), value: '', count: 0, entering: false, leaving: false },
      ];
      const split = splitPollDuration(DEFAULT_POLL_MINUTES);
      this._requestId = token();
      this.setData({
        pollActive: true,
        pollMounted: true,
        pollClosing: false,
        pollOptions: options,
        pollActiveCount: options.length,
        pollFocusedKey: '',
        pollDurationMinutes: split.totalMinutes,
        pollDurationText: formatPollDuration(split),
        pollPickerValue: [split.days, split.hours, split.minutes],
        pollError: '',
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, true, options, split.totalMinutes),
      });
    },
    removePoll() {
      if (this.busy() || !this.data.pollActive) return;
      this.clearPollMotionTimers();
      this._requestId = token();
      const patch = {
        pollActive: false,
        pollClosing: true,
        pollFocusedKey: '',
        pollError: '',
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, false, [], DEFAULT_POLL_MINUTES),
      };
      if (!this.data.quotePostId && !this.data.images.length && !this.data.mediaViewItems.length && this.data.keyboardHeight && !this.data.editorFocused) {
        this.holdViewportDuringKeyboardClose(this.data.keyboardMotionMs);
        patch.keyboardHeight = 0;
        patch.editorFocusRequested = false;
      }
      this.setData(patch);
      this._pollCloseTimer = setTimeout(() => {
        this._pollCloseTimer = null;
        if (!this._unloaded && !this.data.pollActive) this.setData(this.emptyPollState());
      }, POLL_MOTION_MS);
    },
    addPollOption() {
      if (this.busy() || !this.data.pollActive) return;
      const activeCount = this.data.pollOptions.filter(item => !item.leaving).length;
      if (activeCount >= MAX_POLL_OPTIONS) return;
      const key = token();
      const next = [...this.data.pollOptions, { key, value: '', count: 0, entering: true, leaving: false }];
      this._requestId = token();
      this.setData({
        pollOptions: next,
        pollActiveCount: activeCount + 1,
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, true, next, this.data.pollDurationMinutes),
      });
      this._pollOptionTimers = this._pollOptionTimers || new Map();
      const timer = setTimeout(() => {
        this._pollOptionTimers?.delete(key);
        if (this._unloaded) return;
        const idx = this.data.pollOptions.findIndex(item => item.key === key && item.entering);
        if (idx >= 0) this.setData({ [`pollOptions[${idx}].entering`]: false });
      }, 280);
      this._pollOptionTimers.set(key, timer);
    },
    removePollOption(event) {
      if (this.busy() || !this.data.pollActive) return;
      const key = event?.currentTarget?.dataset?.key;
      const active = this.data.pollOptions.filter(item => !item.leaving);
      if (!key || active.length <= MIN_POLL_OPTIONS) return;
      const idx = this.data.pollOptions.findIndex(item => item.key === key && !item.leaving);
      if (idx < 0) return;
      const next = this.data.pollOptions.map((item, at) => (at === idx ? { ...item, entering: false, leaving: true } : item));
      const remainingTexts = next.filter(item => !item.leaving).map(item => item.value);
      const checked = validatePollDraft(remainingTexts, this.data.pollDurationMinutes);
      this._requestId = token();
      this.setData({
        pollOptions: next,
        pollActiveCount: remainingTexts.length,
        ...(this.data.pollFocusedKey === key ? { pollFocusedKey: '' } : {}),
        pollError: checked.duplicate ? checked.reason : '',
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, true, next, this.data.pollDurationMinutes),
      });
      this._pollOptionTimers = this._pollOptionTimers || new Map();
      const prev = this._pollOptionTimers.get(key);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        this._pollOptionTimers?.delete(key);
        if (this._unloaded) return;
        const pruned = this.data.pollOptions.filter(item => item.key !== key);
        this.setData({ pollOptions: pruned });
      }, 220);
      this._pollOptionTimers.set(key, timer);
    },
    onPollOptionFocus(event) {
      if (this._unloaded || this._closing) return;
      const key = event?.currentTarget?.dataset?.key || '';
      this.closeEmoji();
      this._editorFocusUntil = Date.now() + 1000;
      const patch = {};
      if (this.data.pollFocusedKey !== key) patch.pollFocusedKey = key;
      if (this.data.editorFocused) patch.editorFocused = false;
      if (this.data.editorFocusRequested) patch.editorFocusRequested = false;
      if (Object.keys(patch).length) this.setData(patch);
    },
    onPollOptionBlur(event) {
      if (this._unloaded || this._closing) return;
      const key = event?.currentTarget?.dataset?.key || '';
      if (this.data.pollFocusedKey === key) this.setData({ pollFocusedKey: '' });
    },
    onPollOptionInput(event) {
      if (this._unloaded || this._closing || this.data.publishing || this.data.savingDraft || this.data.exitConfirmVisible) return;
      const key = event?.currentTarget?.dataset?.key;
      const idx = this.data.pollOptions.findIndex(item => item.key === key && !item.leaving);
      if (idx < 0) return;
      const raw = normalizePollOption(event?.detail?.value || '');
      const value = Array.from(raw).slice(0, MAX_POLL_OPTION_LENGTH).join('');
      const count = Array.from(value).length;
      const next = this.data.pollOptions.map((item, at) => (at === idx ? { ...item, value, count } : item));
      const activeTexts = next.filter(item => !item.leaving).map(item => item.value);
      const checked = validatePollDraft(activeTexts, this.data.pollDurationMinutes);
      this._requestId = token();
      this.setData({
        [`pollOptions[${idx}].value`]: value,
        [`pollOptions[${idx}].count`]: count,
        pollError: checked.duplicate ? checked.reason : '',
        error: '',
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, true, next, this.data.pollDurationMinutes),
      });
      return value;
    },
    onPollDurationColumnChange(event) {
      if (this.busy()) return;
      const column = Number(event?.detail?.column);
      const value = Number(event?.detail?.value);
      if (!Number.isInteger(column) || column < 0 || column > 2 || !Number.isFinite(value)) return;
      const next = [...(this.data.pollPickerValue || [1, 0, 0])];
      next[column] = value;
      const clamped = clampPollDuration(next[0], next[1], next[2]);
      this.setData({ pollPickerValue: [clamped.days, clamped.hours, clamped.minutes] });
    },
    onPollDurationCancel() {
      const split = splitPollDuration(this.data.pollDurationMinutes);
      this.setData({ pollPickerValue: [split.days, split.hours, split.minutes] });
    },
    onPollDurationChange(event) {
      if (this.busy()) return;
      const [days = 0, hours = 0, minutes = 0] = Array.isArray(event?.detail?.value) ? event.detail.value : [1, 0, 0];
      const clamped = clampPollDuration(days, hours, minutes);
      this._requestId = token();
      this.setData({
        pollDurationMinutes: clamped.totalMinutes,
        pollDurationText: formatPollDuration(clamped),
        pollPickerValue: [clamped.days, clamped.hours, clamped.minutes],
        canPublish: this.hasPublishableContent(this.data.content, this.data.declaration, this.data.images, this.data.campusBusinessDraft, this.data.pollActive, this.data.pollOptions, clamped.totalMinutes),
      });
    },
    cancel() {
      if (this.busy() || this.data.exitConfirmVisible) return;
      if (this.data.panel) { this.closePanel(); return; }
      this.cancelOptimization();
      this.closeEmoji();
      const imageKeys = this.data.images.map(image => image.fileID || image.key);
      const currentPoll = this.pollDraftSnapshot() ? JSON.stringify(this.pollDraftSnapshot()) : '';
      if ((this.data.content.length || this.data.images.length || this.data.quotePostId || this.data.pollActive) && (this.data.content !== (this._savedContent || '') || this.data.declaration !== (this._savedDeclaration || 'none') || JSON.stringify(imageKeys) !== JSON.stringify(this._savedImages || []) || this.data.quotePostId !== (this._savedQuoteId || '') || currentPoll !== (this._savedPoll || '') || this.data.campusSection !== (this._savedCampusSection || '') || JSON.stringify(this.data.campusBusinessDraft) !== (this._savedCampusBusinessDraft || '{}'))) {
        if (this.data.keyboardHeight || this.data.editorFocused || this.data.editorFocusRequested) {
          this.holdViewportDuringKeyboardClose(this.data.keyboardMotionMs);
        }
        this.setData({ exitConfirmVisible: true, exitConfirmClosing: false, panel: '', keyboardHeight: 0, editorFocused: false, editorFocusRequested: false, pollFocusedKey: '', error: '' });
        if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
        return;
      }
      if (!this.data.content.length && !this.data.images.length &&
          !this.data.quotePostId && !this.data.pollActive && !this.clearDraft()) return;
      this.finishClose();
    },
  },
});
