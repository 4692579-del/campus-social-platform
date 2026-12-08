const sections = {
  account: {
    title: '账号与安全',
    icon: '01_account_security',
    groups: [
      { title: '账号绑定', items: [
        { title: '微信账号', action: 'wechatBinding' },
        { title: 'QQ 邮箱', action: 'emailBinding' },
      ] },
      { title: '账号保护', description: '绑定邮箱后可随时开启登录两步验证，解绑邮箱和关闭两步验证需要确认邮箱身份。', items: [
        { title: '登录两步验证', action: 'loginTwoStep' },
        { title: '无法访问原邮箱', action: 'recoverEmail' },
      ] },
      { title: '安全通知', description: '绑定变更、两步验证变更和异常登录等重要安全邮件自动发送。', items: [
        { title: '登录成功邮件', action: 'loginNotices' },
      ] },
      { title: '账号管理', items: [
        { title: '注销账号' },
      ] },
      { title: '退出登录', hideTitle: true, items: [
        { title: '退出登录', action: 'logout' },
      ] },
    ],
  },
  privacy: {
    title: '隐私与互动',
    icon: '02_privacy_interaction',
    groups: [
      { title: '个人主页', items: [
        { title: '主页可见范围' },
        { title: '相册可见范围' },
        { title: '关注与粉丝列表可见范围' },
      ] },
      { title: '动态与联系', items: [
        { title: '私信权限' },
        { title: '谁可以提及我' },
        { title: '陌生人互动限制' },
        { title: '黑名单', url: '/pages/settings/blocked-users' },
      ] },
      { title: '荟萃时刻', description: '可见范围时长指单条荟萃时刻发布后自动隐藏的最晚期限。', items: [
        { title: '可见范围', action: 'storyVisibility' },
      ] },
      { title: '账号发现', items: [
        { title: '允许通过昵称找到我' },
        { title: '允许推荐我的账号' },
      ] },
    ],
  },
  notifications: {
    title: '消息通知',
    icon: '03_notifications',
    groups: [
      { title: '站内提醒', items: [
        { title: '回复与提及' },
        { title: '点赞与引用' },
        { title: '新增关注' },
        { title: '私信消息' },
      ] },
      { title: '校园与系统', items: [
        { title: '认证结果提醒' },
        { title: '系统公告' },
      ] },
      { title: '提醒方式', items: [
        { title: '免打扰时段' },
        { title: '通知预览' },
        { title: '消息红点' },
      ] },
    ],
  },
  content: {
    title: '内容偏好',
    icon: '05_content_preferences',
    groups: [
      { title: '动态广场', items: [
        { title: '个性化推荐' },
        { title: '推荐兴趣标签' },
        { title: '屏蔽关键词' },
        { title: '敏感内容过滤' },
      ] },
      { title: '阅读偏好', items: [
        { title: '默认打开的首页板块' },
        { title: '隐藏剧透内容' },
        { title: '减少推荐已读动态' },
      ] },
    ],
  },
  playback: {
    title: '播放设置',
    icon: '06_playback_settings',
    groups: [
      { title: '视频播放', items: [
        { title: '视频自动播放' },
        { title: '静音' },
      ] },
    ],
  },
  appearance: {
    title: '外观与显示',
    icon: '07_appearance_display',
    groups: [
      { title: '界面材质', items: [
        { title: '液态玻璃', url: '/packages/liquid-glass-lab/pages/settings/index' },
      ] },
      { title: '显示', items: [
        { title: '颜色模式' },
        { title: '列表密度' },
        { title: '时间显示格式' },
      ] },
    ],
  },
  language: {
    title: '语言设置',
    icon: '08_language_settings',
    groups: [
      { title: '语言偏好', items: [
        { title: '界面语言' },
        { title: '内容语言偏好' },
      ] },
    ],
  },
  accessibility: {
    title: '无障碍',
    icon: '09_accessibility',
    groups: [
      { title: '阅读辅助', items: [
        { title: '文字大小' },
        { title: '减少透明效果' },
        { title: '增强分隔线' },
      ] },
      { title: '媒体辅助', items: [
        { title: '优先显示视频字幕' },
        { title: '显示图片说明' },
      ] },
    ],
  },
  permissions: {
    title: '设备权限',
    icon: '04_device_permissions',
    groups: [
      { title: '设备访问', items: [
        { title: '相机权限' },
        { title: '相册权限' },
        { title: '麦克风权限' },
      ] },
      { title: '权限记录', items: [
        { title: '权限使用记录' },
      ] },
    ],
  },
  'post-trash': {
    title: '回收站',
    icon: '10_recycle_bin',
    groups: [
      { title: '已删除的动态', hideTitle: true, items: [
        { title: '已删除的动态' },
      ] },
    ],
  },
  data: {
    title: '数据与存储',
    icon: '11_data_storage',
    groups: [
      { title: '本机存储', items: [
        { title: '媒体缓存' },
        { title: '缓存空间上限' },
      ] },
      { title: '网络用量', items: [
        { title: '省流量模式' },
        { title: '移动网络图片质量' },
        { title: '仅在 Wi-Fi 下预加载媒体' },
      ] },
      { title: '账号数据', items: [
        { title: '导出个人数据' },
        { title: '数据导出申请记录' },
      ] },
    ],
  },
  agreements: {
    title: '协议与隐私指引',
    icon: '12_agreements_privacy',
    groups: [
      { title: '平台文件', items: [
        { title: '服务协议' },
        { title: '隐私保护指引' },
      ] },
    ],
  },
  about: {
    title: '关于Cui（萃）',
    icon: '13_about_cui',
    groups: [
      { title: '应用信息', items: [
        { title: '版本信息' },
        { title: '开源许可' },
      ] },
      { title: '信息公示', items: [
        { title: '数据保留期限' },
        { title: '第三方组件清单' },
      ] },
    ],
  },
};

const groups = [
  { id: 'interaction', entries: ['privacy', 'notifications', 'permissions'] },
  { id: 'experience', entries: ['content', 'playback', 'appearance', 'language', 'accessibility'] },
  { id: 'recycle', entries: ['post-trash'] },
  { id: 'about', entries: ['data', 'agreements', 'about'] },
].map(group => ({
  id: group.id,
  entries: group.entries.map(id => {
    const { title, icon } = sections[id];
    return { id, title, icon, url: '/pages/settings/section?id=' + id };
  }),
}));

module.exports = { sections, groups };
