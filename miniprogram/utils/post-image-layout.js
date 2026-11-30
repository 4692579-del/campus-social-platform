// 仅缓存公开动态图片的已解码尺寸，不保存图片、临时URL或账号状态。
const sizes = new Map(), MAX_ENTRIES = 256;
const round = value => Math.round(value * 100) / 100;
function rememberSize(file, width, height) {
  if (typeof file !== 'string' || !file || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 1000000 || height > 1000000) return false;
  const previous = sizes.get(file);
  if (previous && previous.width === width && previous.height === height) return false;
  sizes.delete(file); sizes.set(file, { width, height });
  if (sizes.size > MAX_ENTRIES) sizes.delete(sizes.keys().next().value);
  return true;
}
function imageLayout(files = [], detail = false, contentWidth, { alignMediaHeight = false } = {}) {
  const available = Number.isFinite(contentWidth) && contentWidth > 0 ? contentWidth : detail ? 718 : 628;
  const size = sizes.get(files[0]), ratio = size ? size.width / size.height : 4 / 3;
  if (files.length <= 1) {
    const width = Math.min(available, 840 * ratio);
    return { galleryWidth: Math.max(.1, round(width / available * 100)), galleryHeight: Math.max(1, round(width / ratio)) };
  }
  // 视频组以最宽的比例定共同高度。极宽媒体在最小高度内等比留白。
  // 纯照片沿用首图定高，连续滑动时每张仍用自己的画框。
  const slideWidth = Math.max(1, available - 44 - 12);
  const aspects = files.map(file => {
    const decoded = sizes.get(file);
    return decoded ? decoded.width / decoded.height : 4 / 3;
  });
  const groupAspect = alignMediaHeight ? Math.max(...aspects) : ratio;
  const height = round(Math.max(alignMediaHeight ? 280 : 360, Math.min(640, slideWidth / groupAspect)));
  const photoFrames = aspects.map(aspect => {
    const width = Math.min(slideWidth, height * aspect);
    return {
      widthRpx: Math.max(1, round(width)),
      height: alignMediaHeight ? height : Math.max(1, round(width / aspect)),
    };
  });
  return { galleryWidth: 100, galleryHeight: height, photoFrames };
}

function patchImageLayout(patch, current, next, prefix = '') {
  for (const key of ['galleryWidth', 'galleryHeight']) {
    if (current[key] !== next[key]) patch[prefix + key] = next[key];
  }
  const frames = next.photoFrames || [];
  const previous = current.photoFrames || [];
  if (frames.length !== previous.length) patch[prefix + 'photoFrames'] = frames;
  else frames.forEach((frame, index) => {
    if (frame.widthRpx !== previous[index].widthRpx || frame.height !== previous[index].height) {
      patch[`${prefix}photoFrames[${index}]`] = frame;
    }
  });
}

// 仅作已解码提示；新节点仍须收到自身load事件才能显示图片。
function hasDecodedSize(file) { return sizes.has(file); }
function cachedSize(file) { return sizes.get(file); }
module.exports = { rememberSize, imageLayout, hasDecodedSize, patchImageLayout, cachedSize };
