const { readGlassMaterial } = require('./dock-transparency');

const { menuMotion, circleMenuMotion, menuMaterial, RETURN_MS: CLOSE_DURATION } = require('./post-menu-motion');
// The glass finishes first. Keep the original label mounted through its settling motion.
const SOURCE_RETURN_MS = 534;

function popoverSurface(api, layout, anchor) {
  return { motion: menuMotion(layout, anchor), material: menuMaterial(api, layout) };
}

function popoverLayout(api, anchor, rows, { windowWidth = 375, safeTop = 0, origin, placement, expandRight = false, secondaryOpen = false } = {}) {
  let windowHeight = 667;
  try {
    const info = api.getWindowInfo();
    windowWidth = info.windowWidth || windowWidth;
    windowHeight = info.windowHeight || windowHeight;
    safeTop = Math.max(safeTop, info.statusBarHeight || 0);
  } catch (error) { /* Older clients use the page measurements. */ }
  const scale = windowWidth / 750;
  const width = Math.min(windowWidth - 24, placement?.width ?? 286 * scale * (placement?.widthScale ?? 1));
  const openWidth = secondaryOpen ? Math.min(width * 2, windowWidth - 24) : width;
  const height = (18 + rows * 72) * scale;
  const anchorWidth = anchor.width || openWidth / 4;
  const anchorTop = Number.isFinite(anchor.top) ? anchor.top : anchor.bottom;
  const anchorHeight = anchor.bottom - anchorTop || anchorWidth;
  const diameter = Math.min(anchorWidth, anchorHeight);
  const centerX = anchor.left + anchorWidth / 2;
  const centerY = anchorTop + anchorHeight / 2;
  if (origin === 'circle') {
    // Stay clear of the system capsule while keeping the real button as the pivot.
    let right = windowWidth - 12;
    try {
      const capsule = api.getMenuButtonBoundingClientRect?.();
      if (capsule?.left && anchorTop < capsule.bottom) right = Math.min(right, capsule.left - 8);
    } catch (_) { /* No capsule on older clients. */ }
    const width = Math.min(172, windowWidth - 24);
    const height = 16 + rows * 44;
    const left = Math.max(12, Math.min(anchor.left - 8, right - width));
    const top = Math.max(safeTop, Math.min(anchorTop, windowHeight - height - 12));
    const box = { width, height, left, top, originX: centerX - left, originY: centerY - top, diameter };
    return { ...box, circle: true, dotScale: width / diameter, motion: circleMenuMotion(box),
      material: menuMaterial(api, box), glassStyle: readGlassMaterial(api) };
  }
  const edgeOffset = origin === 'avatar' ? diameter * Math.SQRT1_2 / 2 : 0;
  const axis = placement?.centerX ?? placement?.center ?? centerX + edgeOffset;
  const alignedLeft = Number.isFinite(placement?.right) ? placement.right - openWidth :
    origin === 'avatar' ? anchor.left : (placement?.center ?? axis) - openWidth / 2;
  const left = Math.max(12, Math.min(alignedLeft, windowWidth - openWidth - 12));
  const below = (placement?.bottom ?? anchor.bottom) + 6, above = anchorTop - height - 6;
  const preferAbove = below + height > windowHeight - 12 && above >= safeTop;
  // Keep the panel on the caption's line while its pivot follows the visible trigger.
  const lastTop = windowHeight - height - 12;
  const top = Number.isFinite(placement?.labelTop)
    ? Math.max(safeTop, Math.min(placement.labelTop, lastTop))
    : placement && !placement.constrainToViewport ? below : Math.max(safeTop, Math.min(preferAbove ? above : below, lastTop));
  const originX = axis - left;
  const originY = (placement?.originY ?? placement?.bottom ?? centerY + edgeOffset) - top;
  const startScaleX = diameter * .44 / openWidth;
  const startScaleY = diameter * .44 / height;
  const startShiftX = (originX - openWidth / 2) * startScaleX;
  const startShiftY = (originY - height / 2) * startScaleY;
  return { width, height, left, top, originX, originY, startScaleX, startScaleY, startShiftX, startShiftY,
    ...(expandRight ? { expandedWidth: Math.min(width * 2, windowWidth - left - 12) } : {}),
    ...popoverSurface(api, { width: openWidth, height, originX, originY, vertical: !origin }, anchor),
    glassStyle: readGlassMaterial(api) };
}

module.exports = { CLOSE_DURATION, SOURCE_RETURN_MS, circleMenuMotion, popoverLayout, popoverSurface };
