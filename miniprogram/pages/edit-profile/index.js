function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { openTab } = require('../../shell/navigation');
const userService = require('../../services/user');
const publishQueue = require('../../services/publish-queue');
const AVATAR_MIN_CROP_EDGE = 256;
const AVATAR_MAX_EDGE = 768;

function wxCall(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}
function todayText() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

Page({
  data: {
    user: null, nickname: '', avatar: '', avatarType: '', choosingAvatar: false, bio: '', bioLength: 0, birthDate: '',
    cover: '', coverType: 'jpg', coverFailed: false, choosingCover: false,
    loading: true, saving: false, dirty: false, error: '', navTop: 28, navButtonHeight: 32, navHeight: 72, today: '',
  },
  onLoad() {
    try {
      const info = wx.getWindowInfo();
      const capsule = wx.getMenuButtonBoundingClientRect();
      const statusBarHeight = info.statusBarHeight || 0;
      const valid = capsule && capsule.height > 0 && capsule.top >= statusBarHeight;
      const top = valid ? capsule.top + capsule.height + 8 : statusBarHeight + 48;
      this.setData({ navTop: valid ? capsule.top : statusBarHeight + 8, navButtonHeight: valid ? capsule.height : 32, navHeight: top });
    } catch (error) { /* 旧客户端使用默认顶部留白。 */ }
    this.setData({ today: todayText() });
    return this.loadProfile();
  },
  onUnload() { this._unloaded = true; },
  async loadProfile(force = false) {
    if (this.data.saving || this.data.choosingCover || this.data.choosingAvatar) return;
    const ticket = this._profileRead = {};
    const current = () => !this._unloaded && this._profileRead === ticket;
    const cached = userService.getCachedUser();
    this.setData({ loading: !cached, error: '' });
    if (cached && !this.data.dirty) this.fillProfile(cached);
    try {
      const user = await userService.restore({ force: force !== false });
      if (!current()) return;
      if (user?._id !== this.data.user?._id || (!this.data.dirty && !this.data.saving &&
          !this.data.choosingAvatar && !this.data.choosingCover && JSON.stringify(user) !== JSON.stringify(this.data.user))) this.fillProfile(user);
      if (!user) this.setData({ error: '请先到“我的”页面登录' });
    } catch (error) {
      if (current() && !userService.getCachedUser()) { this.fillProfile(null); this.setData({ error: error.message }); }
    } finally { if (current() && this.data.loading) this.setData({ loading: false }); }
  },
  fillProfile(user) {
    this.setData({ user, nickname: user?.nickname || '', avatar: user?.avatarFileID || '', avatarType: '',
      bio: user?.bio || '', bioLength: Array.from(user?.bio || '').length, birthDate: user?.birthDate || '',
      cover: user?.coverFileID || '', coverFailed: false, dirty: false });
  },
  canChooseAvatar() {
    const { user, loading, saving, choosingAvatar, choosingCover } = this.data;
    return !this._unloaded && user && !user.xiaocuiProfile && !loading && !saving && !choosingAvatar && !choosingCover;
  },
  async chooseAvatarPhoto() {
    if (!this.canChooseAvatar()) return;
    const owner = this.data.user._id;
    const session = userService.getSessionVersion?.();
    const current = () => !this._unloaded && this.data.user?._id === owner && userService.getSessionVersion?.() === session;
    this.setData({ choosingAvatar: true, error: '' });
    try {
      const selected = await wxCall('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['original'] });
      if (!current()) return;
      let filePath = selected.tempFiles?.[0]?.tempFilePath;
      if (!filePath) return;
      let info = await wxCall('getImageInfo', { src: filePath });
      if (!current()) return;
      const originalEdge = Math.min(info.width, info.height);
      const canCrop = typeof wx.cropImage === 'function' && (typeof wx.canIUse !== 'function' || wx.canIUse('cropImage'));
      if (canCrop && info.width !== info.height) {
        let crop;
        try { crop = await wxCall('cropImage', { src: filePath, cropScale: '1:1' }); }
        catch (error) { if (!/not support|不支持/i.test(error?.errMsg || error?.message || '')) throw error; }
        if (!current()) return;
        if (crop?.tempFilePath) {
          filePath = crop.tempFilePath;
          info = await wxCall('getImageInfo', { src: filePath });
          if (!current()) return;
          if (originalEdge >= AVATAR_MIN_CROP_EDGE && Math.min(info.width, info.height) < AVATAR_MIN_CROP_EDGE) {
            throw new Error('裁剪后图片太小，请选取更大的范围');
          }
        }
      }
      const avatar = await this.exportAvatar(filePath);
      if (!current()) return;
      this.setData({ avatar, avatarType: 'png' });
      this.updateDirty();
    } catch (error) {
      if (current() && !/cancel/i.test(error?.errMsg || error?.message || '')) {
        this.setData({ error: error?.message || '头像选择失败，请重试' });
      }
    } finally { if (!this._unloaded) this.setData({ choosingAvatar: false }); }
  },
  async exportAvatar(filePath) {
    const canvas = await new Promise(resolve => this.createSelectorQuery().select('#avatar-export-canvas')
      .fields({ node: true }).exec(result => resolve(result?.[0]?.node)));
    if (!canvas || this._unloaded) throw new Error('头像处理失败，请重试');
    const image = await new Promise((resolve, reject) => {
      const bitmap = canvas.createImage();
      bitmap.onload = () => resolve(bitmap);
      bitmap.onerror = () => reject(new Error('图片无法读取，请重新选择'));
      bitmap.src = filePath;
    });
    if (this._unloaded) throw new Error('头像处理已取消');
    const cropEdge = Math.min(image.width, image.height);
    if (!(cropEdge > 0)) throw new Error('图片无法读取，请重新选择');
    const size = Math.min(cropEdge, AVATAR_MAX_EDGE);
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high';
    // Export the square pixels without uploading the source photo or its metadata.
    context.drawImage(image, (image.width - cropEdge) / 2, (image.height - cropEdge) / 2, cropEdge, cropEdge, 0, 0, size, size);
    const result = await wxCall('canvasToTempFilePath', { canvas, width: size, height: size, destWidth: size, destHeight: size, fileType: 'png' });
    if (!result.tempFilePath) throw new Error('头像处理失败，请重试');
    return result.tempFilePath;
  },
  onChooseAvatar(event) {
    const avatar = event.detail?.avatarUrl;
    if (!this.canChooseAvatar() || !avatar) return;
    this.setData({ avatar, avatarType: '', error: '' });
    this.updateDirty();
  },
  onNicknameChange(event) { if (!this.data.saving) { this.setData({ nickname: event.detail.value }); this.updateDirty(); } },
  onBioChange(event) {
    if (this.data.saving) return;
    this.setData({ bio: event.detail.value, bioLength: Array.from(event.detail.value).length });
    this.updateDirty();
  },
  onBirthDateChange(event) { if (!this.data.saving) { this.setData({ birthDate: event.detail.value }); this.updateDirty(); } },
  clearBirthDate() { if (!this.data.saving) { this.setData({ birthDate: '' }); this.updateDirty(); } },
  updateDirty() {
    const user = this.data.user;
    if (user) this.setData({ dirty: this.data.nickname.trim() !== user.nickname || this.data.avatar !== user.avatarFileID ||
      this.data.bio.replace(/\r\n?/g, '\n').trim() !== (user.bio || '') || this.data.birthDate !== (user.birthDate || '') ||
      this.data.cover !== (user.coverFileID || '') });
  },
  showLocationNotice() { showAppToast({ title: '位置功能暂未开放', icon: 'none' }); },
  onCoverError() { this.setData({ coverFailed: true }); },
  async chooseCover() {
    if (this.data.loading || this.data.saving || this.data.choosingCover || this.data.choosingAvatar || !this.data.user) return;
    this.setData({ choosingCover: true, error: '' });
    try {
      const chosen = await wxCall('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['compressed'] });
      let filePath = chosen.tempFiles[0].tempFilePath;
      let info = await wxCall('getImageInfo', { src: filePath });
      if (!['jpg', 'jpeg', 'png', 'webp'].includes(info.type.toLowerCase())) throw new Error('请选择 JPG、PNG 或 WebP 封面图片');
      try {
        filePath = (await wxCall('compressImage', { src: filePath, quality: 80, compressedWidth: Math.min(info.width, 1600) })).tempFilePath;
        info = await wxCall('getImageInfo', { src: filePath });
      } catch (error) { /* 无法压缩时检查原图。 */ }
      const file = await new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath, success: resolve, fail: reject }));
      if (!Number.isFinite(file.size) || file.size <= 0 || file.size > 5 * 1024 * 1024) throw new Error('请选择不超过 5MB 的有效封面图片');
      if (this._unloaded) return;
      this.setData({ cover: filePath, coverType: info.type.toLowerCase(), coverFailed: false });
      this.updateDirty();
    } catch (error) {
      if (!this._unloaded && !/cancel/.test(error.errMsg || '')) this.setData({ error: error.message || '封面选择失败，请重试' });
    } finally { if (!this._unloaded) this.setData({ choosingCover: false }); }
  },
  // 使用 form 的最终字段值，兼容微信昵称填写时 input/blur 的触发时机。
  async save(event) {
    if (this.data.loading || this.data.saving || this.data.choosingCover || this.data.choosingAvatar || !this.data.user) return;
    const nickname = this.data.user.xiaocuiProfile ? this.data.user.nickname : (event.detail.value.nickname || '').trim();
    const bio = (event.detail.value.bio === undefined ? this.data.bio : event.detail.value.bio).replace(/\r\n?/g, '\n').trim();
    const birthDate = this.data.birthDate;
    if (!nickname || Array.from(nickname).length > 20) {
      this.setData({ error: '请输入 1—20 个字的昵称' });
      return;
    }
    if (Array.from(bio).length > 160 || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(bio)) {
      this.setData({ error: '简介最多 160 个字，请勿包含控制字符' }); return;
    }
    const date = new Date(birthDate + 'T00:00:00.000Z');
    if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== birthDate || birthDate < '1900-01-01' || birthDate > todayText())) {
      this.setData({ error: '请选择 1900 年至今天之间的有效出生日期' }); return;
    }
    const avatar = this.data.avatar || '';
    const needsAvatarUpload = Boolean(avatar && !this.data.user.xiaocuiProfile && !avatar.startsWith('cloud://'));
    const avatarExt = needsAvatarUpload
      ? (this.data.avatarType || (avatar.match(/\.(png|jpe?g|webp)(?:\?.*)?$/i) || [])[1] || 'jpg').toLowerCase()
      : '';
    const profile = { nickname, avatarFileID: needsAvatarUpload ? '' : avatar, bio, birthDate };
    let tempCoverPath = '';
    let coverExt = '';
    if (this.data.cover !== (this.data.user.coverFileID || '')) {
      const cover = this.data.cover || '';
      if (cover && !cover.startsWith('cloud://')) {
        tempCoverPath = cover;
        coverExt = (this.data.coverType || 'jpg').toLowerCase();
      } else {
        profile.coverFileID = cover;
      }
    }
    const job = publishQueue.enqueueProfileSave({
      userId: this.data.user._id,
      sessionVersion: userService.getSessionVersion(),
      profile,
      tempAvatarPath: needsAvatarUpload ? avatar : '',
      avatarExt,
      tempCoverPath,
      coverExt,
    });
    if (job === '') { showAppToast({ title: '有内容正在发布，请稍后再试', icon: 'none' }); return; }
    wx.navigateBack({ fail: () => openTab({ url: '/pages/home/index' }) });
  },
  cancel() {
    if (this.data.saving || this.data.choosingCover || this.data.choosingAvatar) return;
    wx.navigateBack({ fail: () => openTab({ url: '/pages/home/index' }) });
  },
  backToProfile() { wx.navigateBack({ fail: () => openTab({ url: '/pages/home/index' }) }); },
});
