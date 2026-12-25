const { campusSections } = require('./campus');
const { declarationText } = require('./content-declaration');
function dateOf(raw) {
  const value = raw && typeof raw === 'object' && '$date' in raw ? raw.$date : raw;
  return value ? new Date(value) : null;
}
function postView(post, { detail = false } = {}) {
  const edited = Boolean(post.editedAt);
  const date = dateOf(edited ? post.editedAt : post.createdAt), valid = date && !Number.isNaN(date.getTime());
  const elapsed = valid ? Math.max(0, Date.now() - date.getTime()) : 0;
  const local = valid ? new Date(date.getTime() + 8 * 3600000) : null;
  const pad = n => String(n).padStart(2, '0');
  const relative = !valid ? '' : elapsed < 60000 ? '刚刚' : elapsed < 3600000 ? `${Math.floor(elapsed / 60000)}分钟` :
    elapsed < 86400000 ? `${Math.floor(elapsed / 3600000)}小时` : `${local.getUTCMonth() + 1}月${local.getUTCDate()}日`;
  const clock = valid ? `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}` : '';
  const exact = valid ? `${local.getUTCFullYear()}年${local.getUTCMonth() + 1}月${local.getUTCDate()}日 ${clock}` : '';
  const category = post.scope === 'campus' && campusSections.find(item => item.key === post.campusSection);
  return { ...post, ...(category ? { campusCategoryText: category.label } : {}), declarationText: declarationText(post.declaration),
    timeText: !valid ? '' : edited ? `编辑于${relative}` : relative,
    exactTime: !valid ? '' : edited ? `编辑于${exact}` : exact,
    ...(detail ? { detailTime: valid ? `${edited ? '编辑于 ' : ''}${clock} · ${local.getUTCFullYear()}/${local.getUTCMonth() + 1}/${local.getUTCDate()}` : '' } : {}) };
}
function token() { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`; }
function postPreview(post) {
  const content = post.fullContent || post.content || '';
  const points = Array.from(content);
  return postView({ ...post, content: points.length > 280 ? points.slice(0, 280).join('') : content, fullContent: content, truncated: points.length > 280 });
}
function nav(page) {
  try {
    const info = wx.getWindowInfo(), capsule = wx.getMenuButtonBoundingClientRect();
    const top = capsule && capsule.height ? capsule.top : (info.statusBarHeight || 0) + 8;
    const height = capsule && capsule.height || 32;
    page.setData({ navTop: top, navButtonHeight: height, navHeight: top + height + 8 });
  } catch (error) { /* 旧客户端保留默认导航栏高度。 */ }
}
module.exports = { postView, postPreview, token, nav };
