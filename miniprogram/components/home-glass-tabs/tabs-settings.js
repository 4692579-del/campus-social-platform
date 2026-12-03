// 首页顶部胶囊式标签栏液态玻璃光学与材质参数。
// 静止态为最普通的纯白扁平胶囊（零阴影、零描边）；
// 放大及移动过程中完整启用与底部导航栏一致的液态玻璃光学折射、360°壁厚高光与悬浮阴影。
const TABS_GLASS_DEFAULTS = Object.freeze({
  // 文字凸面斯涅尔折射（抬起中心 1× 不放大，仅边缘自然折射）
  textZoom: 1,
  textBevel: 34,
  textThickness: 24,
  textDomeHeight: 34,
  textIor: 1.56,
  textCurve: 2.8,
  textDispersion: 0.22,
  textRimBlur: 1.4,

  // 顶部灰底轨道上下边缘及两端圆弧的连续 S-曲线向外折射
  liftedBevel: 46,
  edgeRefraction: 10.5,
  edgeRise: 0.9,
  edgeCurve: 2,
  sideEdgeRatio: 0.78,
  edgeDispersion: 1.25,
  trackContrastBoost: 0.085,

  // 放大及移动过程中的液态玻璃反光与壁厚光泽（高光宽度同步 0.85px 标准）
  reflection: 100,
  bevelGlow: 100,
  domeClarity: 78,
  reflectionBlur: 0.85,
  topHighlight: 94,
  bottomHighlight: 88,
  topHighlightOffset: 0.85,
  bottomHighlightOffset: 0.85,
  straightHighlight: 48,

  // 放大及移动过程中的轮廓灰边与内外阴影（静止态不生效）
  dropShadow: 100,
  edgeWidth: 0.62,
  edgeStrength: 92,
  sideEdgeStrength: 105,
  shadowStrength: 70,
  shadowBlur: 1,
  shadowOffset: 1,
  shadowSpread: 1,

  // 静止纯白实体胶囊 → 抬起/滑动清透液态玻璃白底不透明度过渡（百分比）
  idleWhiteOpacity: 100,
  glassWhiteOpacity: 22,
});

// 顶部标签栏几何与配色常量（与原有设计 100% 保持一致）
const TABS_STYLE = Object.freeze({
  trackHeightRpx: 74,
  insetRpx: 6,
  canvasPadRpx: 36,
  fontSizeRpx: 28,
  trackColor: [236, 238, 242], // #eceef2
  idleTextColor: '#5b636e',
  activeTextColor: '#15191d',
  idleFontWeight: 600,
  activeFontWeight: 700,
  liftScaleX: 0.16,
  liftScaleY: 0.36,
});

module.exports = { TABS_GLASS_DEFAULTS, TABS_STYLE };
