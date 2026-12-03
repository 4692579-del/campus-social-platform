// 液态玻璃设置页滑杆的光学折射与材质参数。
// 与首页顶部标签栏（home-glass-tabs）保持同一套斯涅尔凸面折射、S-曲线边缘折射、
// 360°壁厚高光、0.85px 上下高光与 3D 悬浮阴影参数；静止态保留原有纯白圆润滑块及柔和外阴影。
const SLIDER_GLASS_DEFAULTS = Object.freeze({
  // 蓝/灰轨道与中心吸附圆点的凸面斯涅尔折射（抬起中心 1× 不放大，边缘自然折射与色散）
  domeZoom: 1,
  domeBevel: 34,
  domeThickness: 24,
  domeHeight: 34,
  domeIor: 1.56,
  domeCurve: 2.8,
  domeDispersion: 0.22,
  domeRimBlur: 1.4,

  // 外层滑杆胶囊底边与页面背景的连续 S-曲线向外折射
  liftedBevel: 46,
  edgeRefraction: 10.5,
  edgeRise: 0.9,
  edgeCurve: 2,
  sideEdgeRatio: 0.78,
  edgeDispersion: 1.25,
  trackContrastBoost: 0.05,

  // 放大及移动过程中的液态玻璃反光与壁厚光泽（与首页标签栏 0.85px 高光标准一致）
  reflection: 100,
  bevelGlow: 100,
  domeClarity: 78,
  reflectionBlur: 0.85,
  topHighlight: 94,
  bottomHighlight: 88,
  topHighlightOffset: 0.85,
  bottomHighlightOffset: 0.85,
  straightHighlight: 48,

  // 放大及移动过程中的轮廓灰边与内外阴影
  dropShadow: 100,
  edgeWidth: 0.62,
  edgeStrength: 92,
  sideEdgeStrength: 105,
  shadowStrength: 70,
  shadowBlur: 1,
  shadowOffset: 1,
  shadowSpread: 1,

  // 静止纯白滑块（100%）→ 抬起/滑动清透液态玻璃白底不透明度（百分比）
  idleWhiteOpacity: 100,
  glassWhiteOpacity: 16,
});

// 滑杆几何与配色常量（与 miniprogram/pages/liquid-glass/index.wxss 保持像素一致）
const SLIDER_STYLE = Object.freeze({
  trackStart: 6,
  trackEnd: 94,
  trackHeightRpx: 10,
  pillHeightRpx: 88,
  thumbWidthRpx: 64,
  thumbHeightRpx: 42,
  opticsRefHeightRpx: 62,
  markOffsetRpx: 12.5,
  markRadiusRpx: 2.5,
  canvasPadXRpx: 56,
  canvasPadYRpx: 32,
  trackColor: [227, 227, 229],      // #e3e3e5
  fillColor: [52, 127, 241],        // #347ff1
  markColor: [198, 198, 200],       // #c6c6c8
  markActiveColor: [140, 153, 174], // #8c99ae
  pillColor: [253, 253, 253],       // #fdfdfd
  pillBorderColor: [230, 232, 236], // #e6e8ec
  pageBgColor: [242, 242, 246],     // #f2f2f6
  restShadowColor: [28, 30, 38],
  liftScaleX: 0.48,
  liftScaleY: 0.48,
});

module.exports = { SLIDER_GLASS_DEFAULTS, SLIDER_STYLE };
