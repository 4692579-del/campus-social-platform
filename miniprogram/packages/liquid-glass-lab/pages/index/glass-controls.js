const { GLASS_DEFAULTS } = require('../../../../custom-tab-bar/glass-settings');
const { HIGHLIGHT_BLUR, EDGE_WIDTH, TOP_HIGHLIGHT, BOTTOM_HIGHLIGHT } = require('../../../../custom-tab-bar/dock-texture');

// Label, initial value, minimum, maximum, and the value of one slider tick.
const controls = {
  '内胶囊 · 图标折射（苹果液态玻璃）': {
    iconZoom: ['抬起中心放大', GLASS_DEFAULTS.iconZoom, 1, 1.3, .01, '×'],
    iconBevel: ['图标折射边宽', GLASS_DEFAULTS.iconBevel, 10, 42, 1, '%'],
    iconThickness: ['玻璃悬空厚度', GLASS_DEFAULTS.iconThickness, 5, 40, 1, '%'],
    iconDomeHeight: ['玻璃拱起高度', GLASS_DEFAULTS.iconDomeHeight, 6, 45, 1, '%'],
    iconIor: ['折射率 IOR', GLASS_DEFAULTS.iconIor, 1.15, 2, .01],
    iconCurve: ['边缘曲率指数', GLASS_DEFAULTS.iconCurve, 1.8, 5.5, .1],
    iconDispersion: ['图标色散强度', GLASS_DEFAULTS.iconDispersion, 0, .4, .01],
    iconRimBlur: ['边缘光学柔化', GLASS_DEFAULTS.iconRimBlur, 0, 4, .1, 'px'],
  },
  '内胶囊 · 导航栏边缘折射': {
    liftedBevel: ['边缘折射范围', GLASS_DEFAULTS.liftedBevel, 12, 52, 1, '%'],
    edgeRefraction: ['边缘内收深度', GLASS_DEFAULTS.edgeRefraction, 0, 16, .2, '%'],
    edgeRise: ['肩部过渡柔度', GLASS_DEFAULTS.edgeRise, .4, 1.6, .05],
    edgeCurve: ['内侧折弯陡度', GLASS_DEFAULTS.edgeCurve, 1.2, 4.5, .1],
    sideEdgeRatio: ['左右端盖折射倍率', GLASS_DEFAULTS.sideEdgeRatio, .2, 1.4, .05],
    edgeDispersion: ['边缘微色散', GLASS_DEFAULTS.edgeDispersion, 0, 3, .1],
    edgeFeather: ['裁切交界光学羽化', GLASS_DEFAULTS.edgeFeather, 0, 8, .2, 'px'],
    edgeOutlineKeep: ['抬起内收白边保留', GLASS_DEFAULTS.edgeOutlineKeep, 0, 100, 1, '%'],
  },
  '内胶囊 · 反光': {
    reflection: ['反光强度', GLASS_DEFAULTS.reflection, 0, 100, 1, '%'],
    bevelGlow: ['360° 玻璃壁厚光泽', GLASS_DEFAULTS.bevelGlow, 0, 200, 5, '%'],
    domeClarity: ['顶面通透提亮', GLASS_DEFAULTS.domeClarity, 0, 200, 5, '%'],
    reflectionBlur: ['反光柔度', HIGHLIGHT_BLUR, .5, 5, .1, 'px'],
    topHighlight: ['上侧光源亮度', TOP_HIGHLIGHT.opacity * 100, 0, 100, 1, '%'],
    bottomHighlight: ['下侧光源亮度', BOTTOM_HIGHLIGHT.opacity * 100, 0, 100, 1, '%'],
    topHighlightOffset: ['上侧光源偏移', TOP_HIGHLIGHT.offset, 0, 5, .1, 'px'],
    bottomHighlightOffset: ['下侧光源偏移', -BOTTOM_HIGHLIGHT.offset, 0, 5, .1, 'px'],
    straightHighlight: ['上下直边反光保留量', GLASS_DEFAULTS.straightHighlight, 0, 100, 1, '%'],
  },
  '内胶囊 · 灰边与阴影': {
    dropShadow: ['抬起悬浮外阴影', GLASS_DEFAULTS.dropShadow, 0, 200, 5, '%'],
    edgeWidth: ['灰边宽度', EDGE_WIDTH, 0, 2, .05, 'px'],
    edgeStrength: ['上下灰边强度', GLASS_DEFAULTS.edgeStrength, 0, 200, 1, '%'],
    sideEdgeStrength: ['圆弧灰边强度', GLASS_DEFAULTS.sideEdgeStrength, 0, 200, 1, '%'],
    shadowStrength: ['内阴影强度', GLASS_DEFAULTS.shadowStrength, 0, 300, 1, '%'],
    shadowBlur: ['内阴影柔度倍率', GLASS_DEFAULTS.shadowBlur, .3, 2, .05],
    shadowOffset: ['内阴影偏移倍率', GLASS_DEFAULTS.shadowOffset, 0, 2, .05],
    shadowSpread: ['内阴影扩散倍率', GLASS_DEFAULTS.shadowSpread, 0, 2, .05],
  },
  '内胶囊 · 底色': {
    idleOpacity: ['静止底色不透明度', GLASS_DEFAULTS.idleOpacity, 0, 100, 1, '%'],
    transitionOpacity: ['抬起过渡底色不透明度', GLASS_DEFAULTS.transitionOpacity, 0, 100, .5, '%'],
    glassOpacity: ['玻璃态底色不透明度', GLASS_DEFAULTS.glassOpacity, 0, 100, 1, '%'],
    tintRed: ['底色红', GLASS_DEFAULTS.tintRed, 0, 255, 1],
    tintGreen: ['底色绿', GLASS_DEFAULTS.tintGreen, 0, 255, 1],
    tintBlue: ['底色蓝', GLASS_DEFAULTS.tintBlue, 0, 255, 1],
  },
  '大导航栏 · 磨砂底板': {
    backdropBlur: ['背景模糊', GLASS_DEFAULTS.backdropBlur, 0, 24, .1, 'px'],
    backdropOpacity: ['白色底板不透明度', GLASS_DEFAULTS.backdropOpacity, 0, 100, 1, '%'],
    backdropSaturation: ['背景饱和度', GLASS_DEFAULTS.backdropSaturation, 0, 200, 1, '%'],
  },
};

const settingsByKey = {};
const defaults = {};
const groups = Object.entries(controls).map(([label, entries]) => ({
  label,
  sliders: Object.entries(entries).map(([key, [title, value, min, max, step, unit = '']]) => {
    settingsByKey[key] = { min, max, step };
    defaults[key] = value;
    return { key, title, unit, max: Math.round((max - min) / step) };
  }),
}));

function valueForTick(key, tick) {
  const control = Object.prototype.hasOwnProperty.call(settingsByKey, key) && settingsByKey[key];
  if (!control || !Number.isFinite(tick)) return undefined;
  const { min, max, step } = control;
  return Number(Math.max(min, Math.min(max, min + Math.round(tick) * step)).toFixed(3));
}

function ticksForSettings(settings) {
  return Object.fromEntries(Object.entries(settingsByKey).map(([key, { min, step }]) =>
    [key, Math.round((settings[key] - min) / step)]));
}

module.exports = { defaults, groups, valueForTick, ticksForSettings };
