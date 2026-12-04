const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const { DEFAULT_LAYOUT, readTabLayout, patchState } = require('../../utils/tab-page-layout');
const { readBlur } = require('../../utils/dock-blur');
const { glassMaterialStyle } = require('../../utils/dock-transparency');
const { settingsForBlur, backdropStyle } = require('../../custom-tab-bar/glass-settings');

const STARTER_PROMPTS = [
  { id: 'p-cert', text: '学生证拍照有什么要求，审核需要多久？' },
  { id: 'p-ai', text: '在评论区怎么让小萃看懂动态配图回答我？' },
  { id: 'p-review', text: '动态没有通过审核，应该怎么排查或申诉？' },
  { id: 'p-quota', text: '小萃 AI 的小时和每日额度什么时候重置？' },
  { id: 'p-polish', text: '发帖只选图片不写字，怎么让小萃写文案？' },
  { id: 'p-unverified', text: '未完成学校认证，哪些板块可以直接使用？' },
  { id: 'p-pin', text: '个人主页怎么置顶动态？引用动态在哪看？' },
  { id: 'p-declare', text: '什么时候需要勾选动态的「内容声明」？' },
  { id: 'p-account', text: '怎么修改个人资料或查看我的 8 位公开 ID？' },
];

const PROMPT_INTERVAL_MS = 2000;

function computePromptSlot(index, activeIndex, total) {
  let diff = (index - activeIndex) % total;
  if (diff > total / 2) diff -= total;
  if (diff < -total / 2) diff += total;
  if (diff === 0) return 'center';
  if (diff === -1) return 'top';
  if (diff === 1) return 'bottom';
  if (diff === -2) return 'exit';
  if (diff === 2) return 'enter';
  return 'parked';
}

function buildStarterPrompts(activeIndex) {
  const total = STARTER_PROMPTS.length;
  return STARTER_PROMPTS.map((item, index) => ({
    ...item,
    slot: computePromptSlot(index, activeIndex, total),
  }));
}

const HELP_SHORTCUTS = [
  { label: '认证指引', icon: 'certification-guide', guideId: 'guide-cert' },
  { label: 'AI 技巧', icon: 'ai-tips', guideId: 'guide-ai' },
  { label: '社区指南', icon: 'community-guide', guideId: 'guide-square' },
  { label: '安全守护', icon: 'safety-guide', guideId: 'guide-safety' },
  { label: '安全中心', icon: 'safety-center' },
  { label: '我的举报', icon: 'my-reports' },
  { label: '我的违规', icon: 'my-violations' },
  { label: '违规申诉', icon: 'violation-appeal' },
];

const GUIDES = [
  {
    id: 'guide-cert',
    kicker: '认证指引',
    title: '三步完成学生身份认证',
    summary: '清晰拍摄学生证或校园卡信息页，快速解锁校园圈与互助服务。',
    tone: 'cobalt',
    steps: [
      '从首页侧栏进入「认证」，搜索并选择你所在的学校。',
      '上传学生证、校园卡或录取通知书的信息页，确保学校、姓名、学号与在读信息清晰完整，不要只拍封面。',
      '建议提前遮挡身份证号等无关隐私信息；提交后由管理员人工审核，材料不会展示在公开主页中。',
    ],
  },
  {
    id: 'guide-ai',
    kicker: 'AI 技巧',
    title: '用好小萃润色与评论识图',
    summary: '发帖没灵感时让小萃帮你润色或看图写文案，评论区还能直接看图答疑。',
    tone: 'indigo',
    steps: [
      '发布动态时输入文字或添加图片，点击工具栏上方的「使用小萃优化内容」即可润色；文案留空时也能根据所选图片自动撰写文案，并支持随时恢复原文。',
      '在动态评论区点击输入框左侧的「问问小萃」，小萃会结合原动态正文与公开配图为你直接解答。',
      '问答与润色共用账号额度，按北京时间每整点与每日 0 点自动重置，可在侧栏「关于小萃AI」查看实时进度。',
    ],
  },
  {
    id: 'guide-square',
    kicker: '社区指南',
    title: '发帖、引用与内容声明',
    summary: '了解广场图文视频上限、个人主页置顶及内容声明的使用场景。',
    tone: 'teal',
    steps: [
      '新发布广场动态正文最多 150 字，图片和视频合计最多 3 个；未认证普通登录用户也可自由浏览、发帖、点赞与评论。',
      '当内容涉及 AI 生成、个人观点、搬运转载、虚构演绎或商业推广时，可在发布面板添加对应「内容声明」。',
      '在个人主页「动态 → 广场」可为本人的普通动态设置一条置顶；任意公开动态下方点击引用按钮，即可带着原动态卡片发表看法。',
    ],
  },
  {
    id: 'guide-safety',
    kicker: '安全守护',
    title: '隐私可见范围与社区举报',
    summary: '遇到不适内容随时举报，合理设置互动与黑名单保护个人边界。',
    tone: 'amber',
    steps: [
      '点击任意动态或评论右上角的更多菜单，即可一键提交举报，管理员会核查处理。',
      '个人主页访客仅能看到你的公开资料与已发布广场成品，认证材料、私有原件与内部账号信息均严格保密。',
      '更多隐私可见范围、私信权限及黑名单管理可在侧栏「设置 → 隐私与互动」中持续关注开放进度。',
    ],
  },
];

const FAQ_TABS = [
  { id: 'featured', label: '常见' },
  { id: 'certification', label: '认证' },
  { id: 'square', label: '动态' },
  { id: 'xiaocui', label: '小萃 AI' },
  { id: 'safety', label: '安全' },
];

const ALL_FAQS = [
  {
    id: 'unverified-access',
    category: 'certification',
    featured: true,
    question: '未完成学校认证，哪些功能可以直接使用？',
    answer: '未认证的普通登录用户可直接浏览、发布动态广场内容，并参与点赞、回复和引用；加入校园圈以及参与校园跑腿、二手集市需要完成学校认证。',
  },
  {
    id: 'post-review',
    category: 'safety',
    featured: true,
    question: '为什么动态或评论提交时提示未通过审核？',
    answer: '系统会对发布的正文和回复进行内容安全校验，包含违规或不宜公开的内容会被拦截。你可以调整表述后重试，如需核查可留意后续开放的申诉中心。',
  },
  {
    id: 'ai-quota',
    category: 'xiaocui',
    featured: true,
    question: '小萃 AI 额度用完了怎么办？什么时候恢复？',
    answer: '「问问小萃」与「内容优化」共用账号额度，按北京时间每小时整点与每日 0 点自动重置，你可以在侧栏「关于小萃AI」随时查看当前使用进度。',
  },
  {
    id: 'square-pin-quote',
    category: 'square',
    featured: true,
    question: '怎么置顶动态？引用动态会显示在主页哪里？',
    answer: '在个人主页「动态 → 广场」中可为本人的普通动态设置一条置顶；带有引用的动态会自动归类在个人主页的「引用」标签下，方便与普通动态区分浏览。',
  },
  {
    id: 'cert-material',
    category: 'certification',
    featured: false,
    question: '上传的认证证件照会被别人看到吗？',
    answer: '不会。认证材料仅用于管理员核验学生身份，绝不会展示在你的个人主页、相册或任何公开动态中。',
  },
  {
    id: 'cert-rejected',
    category: 'certification',
    featured: false,
    question: '认证审核被驳回常见原因有哪些？',
    answer: '常见原因包括只拍了学生证封面、反光模糊看不清学校或学号、填写的姓名学号与证件不一致，或使用了身份证等非在读证明材料。',
  },
  {
    id: 'square-limits',
    category: 'square',
    featured: false,
    question: '发布动态和发表评论的字数与媒体限制是多少？',
    answer: '广场动态正文上限为 150 字，图片和视频合计最多 3 个；评论与楼中回复单条上限为 50 字。',
  },
  {
    id: 'content-declaration',
    category: 'square',
    featured: false,
    question: '「内容声明」发布后展示在哪里？',
    answer: '选择非「无需声明」后，声明标识会跟随动态真实保存，并展示在首页、个人主页与动态详情页的正文或配图下方。',
  },
  {
    id: 'ai-vision',
    category: 'xiaocui',
    featured: false,
    question: '评论区「问问小萃」怎么触发？手动打 @小萃 有用吗？',
    answer: '请点击评论输入框左侧的浅蓝「问问小萃」胶囊来唤起，手动输入昵称不会触发 AI；唤起后小萃还会自动结合当前动态的公开配图进行回答。',
  },
  {
    id: 'ai-polish-empty',
    category: 'xiaocui',
    featured: false,
    question: '发帖时只选了图片没写字，小萃能帮我写文案吗？',
    answer: '可以。添加图片后点击工具栏上方的「使用小萃优化内容」，小萃会根据你选择的图片自动撰写贴合画面的文案，填入后也可一键恢复原文。',
  },
  {
    id: 'safety-report',
    category: 'safety',
    featured: false,
    question: '如何举报不当动态或回复？',
    answer: '点击目标动态或评论右上角的更多菜单，选择举报即可提交给管理员核查；如果是你自己的评论或动态，也可以直接选择删除。',
  },
  {
    id: 'safety-comment-collapse',
    category: 'safety',
    featured: false,
    question: '评论区点心碎折叠会影响其他人看到吗？',
    answer: '不会。心碎折叠仅对当前登录账号生效，用于个人整理评论视野，不会隐藏其他用户看到的评论内容。',
  },
];

function filterFaqs(tabId) {
  if (tabId === 'featured') return ALL_FAQS.filter(item => item.featured);
  return ALL_FAQS.filter(item => item.category === tabId);
}

Page({
  data: {
    ...DEFAULT_LAYOUT,
    navFrosted: false,
    glassStyle: '',
    labBackdropStyle: '',
    keyboardHeight: 0,
    motionMs: 260,
    user: null,
    starterActiveIndex: 1,
    starterPrompts: buildStarterPrompts(1),
    helpShortcuts: HELP_SHORTCUTS,
    faqTabs: FAQ_TABS,
    activeFaqTab: 'featured',
    faqIndicatorLeft: 0,
    faqIndicatorWidth: 0,
    faqIndicatorReady: false,
    faqSwitching: false,
    visibleFaqs: filterFaqs('featured'),
    expandedFaqId: '',
    activeGuide: null,
    guideSheetOpen: false,
    promptInput: '',
    dockFocused: false,
  },

  onLoad() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
    this.updateLayout();
    this.syncLocalState();
  },

  onReady() {
    this.measureFaqIndicator(this.data.activeFaqTab, false);
  },

  onShow() {
    this.syncLocalState();
    this.startPromptCarousel();
  },

  onHide() {
    this.stopPromptCarousel();
    this.clearMotionTimers();
    if (this.data.keyboardHeight) this.setData({ keyboardHeight: 0 });
  },

  onResize() {
    this.updateLayout();
    this.measureFaqIndicator(this.data.activeFaqTab, false);
  },

  onUnload() {
    this.stopPromptCarousel();
    this.clearMotionTimers();
    this.prepareReturn();
    this._returnPage = null;
  },

  clearMotionTimers() {
    if (this._guideCloseTimer) {
      clearTimeout(this._guideCloseTimer);
      this._guideCloseTimer = null;
    }
    if (this._guideOpenTimer) {
      clearTimeout(this._guideOpenTimer);
      this._guideOpenTimer = null;
    }
    if (this._faqSwitchTimer) {
      clearTimeout(this._faqSwitchTimer);
      this._faqSwitchTimer = null;
    }
  },

  onPageScroll(event) {
    const frosted = Boolean(event && event.scrollTop > 24);
    if (frosted !== this.data.navFrosted) {
      this.setData({ navFrosted: frosted });
    }
  },

  updateLayout() {
    const { navTop, navButtonHeight, navHeight } = readTabLayout(wx);
    patchState(this, { navTop, navButtonHeight, navHeight });
  },

  syncLocalState() {
    const user = users.getCachedUser();
    const blur = readBlur(wx);
    const glassStyle = glassMaterialStyle(blur);
    const labBackdropStyle = backdropStyle(settingsForBlur(blur));
    patchState(this, { user: user || null, glassStyle, labBackdropStyle });
  },

  onPromptInput(event) {
    this.setData({ promptInput: event.detail.value || '' });
  },

  onDockFocus(event) {
    const height = Math.max(0, Math.round(Number(event?.detail?.height) || 0));
    const patch = { dockFocused: true };
    if (height > 0 && height !== this.data.keyboardHeight) {
      patch.keyboardHeight = height;
      patch.motionMs = 260;
    }
    this.setData(patch);
  },

  onDockBlur() {
    const patch = { dockFocused: false };
    if (this.data.keyboardHeight) {
      patch.keyboardHeight = 0;
      patch.motionMs = 240;
    }
    this.setData(patch);
  },

  onDockKeyboardHeightChange(event) {
    const height = Math.max(0, Math.round(Number(event?.detail?.height) || 0));
    const rawDuration = Number(event?.detail?.duration);
    const motionMs = Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.min(360, Math.max(180, Math.round(rawDuration * 1000)))
      : (height > 0 ? 260 : 240);
    if (height === this.data.keyboardHeight) return;
    this.setData({ keyboardHeight: height, motionMs });
  },

  clearPrompt() {
    this.setData({ promptInput: '' });
  },

  startPromptCarousel() {
    this.stopPromptCarousel();
    this._promptTimer = setInterval(() => {
      this.stepPromptCarousel(1);
    }, PROMPT_INTERVAL_MS);
  },

  stopPromptCarousel() {
    if (this._promptTimer) {
      clearInterval(this._promptTimer);
      this._promptTimer = null;
    }
  },

  stepPromptCarousel(delta) {
    const total = STARTER_PROMPTS.length;
    const next = (this.data.starterActiveIndex + delta + total) % total;
    this.setData({
      starterActiveIndex: next,
      starterPrompts: buildStarterPrompts(next),
    });
  },

  onPromptTouchStart(event) {
    this.stopPromptCarousel();
    const touch = event?.touches?.[0];
    this._promptTouchY = touch ? touch.clientY : null;
    this._promptSwiped = false;
  },

  onPromptTouchMove(event) {
    const startY = this._promptTouchY;
    const touch = event?.touches?.[0];
    if (startY === null || !touch) return;
    if (Math.abs(touch.clientY - startY) > 10) {
      this._promptSwiped = true;
    }
  },

  onPromptTouchEnd(event) {
    const startY = this._promptTouchY;
    this._promptTouchY = null;
    const touch = event?.changedTouches?.[0];
    if (startY !== null && touch) {
      const dy = touch.clientY - startY;
      if (dy < -24) this.stepPromptCarousel(1);
      else if (dy > 24) this.stepPromptCarousel(-1);
    }
    this.startPromptCarousel();
  },

  onPromptTouchCancel() {
    this._promptTouchY = null;
    this._promptSwiped = false;
    this.startPromptCarousel();
  },

  onTapStarterPrompt(event) {
    if (this._promptSwiped) {
      this._promptSwiped = false;
      return;
    }
    const text = event.currentTarget.dataset.text || '';
    if (!text) return;
    this.setData({ promptInput: text });
    wx.showToast({ title: '小萃智能客服即将上线', icon: 'none' });
  },

  onSubmitPrompt() {
    const text = (this.data.promptInput || '').trim();
    if (!text) {
      wx.showToast({ title: '输入你想询问的问题试试', icon: 'none' });
      return;
    }
    wx.showToast({ title: '小萃智能客服即将上线', icon: 'none' });
  },

  measureFaqIndicator(tabId, animate = true) {
    const index = FAQ_TABS.findIndex(item => item.id === tabId);
    if (index < 0) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('.hc-faq-tabs').boundingClientRect();
    query.selectAll('.hc-faq-tab-label').boundingClientRect();
    query.exec(results => {
      const container = results && results[0];
      const labels = results && results[1];
      const target = labels && labels[index];
      if (!container || !target) return;
      const left = Math.max(0, Math.round(target.left - container.left));
      const width = Math.max(16, Math.round(target.width));
      this.setData({
        faqIndicatorLeft: left,
        faqIndicatorWidth: width,
        faqIndicatorReady: animate ? true : this.data.faqIndicatorReady,
      }, () => {
        if (!animate && !this.data.faqIndicatorReady) {
          if (typeof wx.nextTick === 'function') {
            wx.nextTick(() => this.setData({ faqIndicatorReady: true }));
          } else {
            this.setData({ faqIndicatorReady: true });
          }
        }
      });
    });
  },

  onOpenGuide(event) {
    const id = event.currentTarget.dataset.id;
    const guide = GUIDES.find(item => item.id === id);
    if (!guide) return;
    if (this._guideCloseTimer) {
      clearTimeout(this._guideCloseTimer);
      this._guideCloseTimer = null;
    }
    if (this._guideOpenTimer) {
      clearTimeout(this._guideOpenTimer);
      this._guideOpenTimer = null;
    }
    this.setData({ activeGuide: guide, guideSheetOpen: false }, () => {
      this._guideOpenTimer = setTimeout(() => {
        this._guideOpenTimer = null;
        this.setData({ guideSheetOpen: true });
      }, 24);
    });
  },

  closeGuide() {
    if (!this.data.activeGuide) return;
    if (this._guideOpenTimer) {
      clearTimeout(this._guideOpenTimer);
      this._guideOpenTimer = null;
    }
    if (this._guideCloseTimer) {
      clearTimeout(this._guideCloseTimer);
      this._guideCloseTimer = null;
    }
    this.setData({ guideSheetOpen: false });
    this._guideCloseTimer = setTimeout(() => {
      this._guideCloseTimer = null;
      this.setData({ activeGuide: null });
    }, 300);
  },

  stopPropagation() {},

  onSelectFaqTab(event) {
    const tabId = event.currentTarget.dataset.id;
    if (!tabId || tabId === this.data.activeFaqTab) return;
    if (this._faqSwitchTimer) {
      clearTimeout(this._faqSwitchTimer);
      this._faqSwitchTimer = null;
    }
    this.measureFaqIndicator(tabId, true);
    this.setData({
      activeFaqTab: tabId,
      expandedFaqId: '',
      faqSwitching: true,
    });
    this._faqSwitchTimer = setTimeout(() => {
      this._faqSwitchTimer = null;
      this.setData({
        visibleFaqs: filterFaqs(tabId),
        faqSwitching: false,
      });
    }, 110);
  },

  onToggleFaq(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    this.setData({
      expandedFaqId: this.data.expandedFaqId === id ? '' : id,
    });
  },

  onComingSoon(event) {
    const label = event.currentTarget.dataset.label || '该功能';
    wx.showToast({ title: `${label}即将上线`, icon: 'none' });
  },

  prepareReturn() {
    if (this._returnPrepared) return true;
    if (!this._returnPage || typeof this._returnPage.prepareMenuReturn !== 'function') return false;
    this._returnPage.prepareMenuReturn();
    this._returnPrepared = true;
    return true;
  },

  back() {
    if (this._returning) return;
    this._returning = true;
    const fail = () => { this._returning = false; };
    const fallback = this._returnPage && this._returnPage.route === 'pages/search/index' ? 'search' : 'home';
    const navigate = () => wx.navigateBack({
      fail: () => openTab({ url: '/pages/' + fallback + '/index', fail }),
    });
    if (this.prepareReturn() && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
