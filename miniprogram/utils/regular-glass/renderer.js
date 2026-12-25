// IPR WebGL glassBase, sdfCorner and sdfDiffuseKeyFillHighlightColor.
// MIT attribution, adaptations and source versions in NOTICE.txt.
const { makeProgram, CONTEXT_OPTIONS } = require('../liquid-glass-lens');
const { raster } = require('./field');
const { edgePng } = require('./edge-png');

const GLASS_GLSL = `
uniform vec4 uBox;     // half size, extent, radius
uniform vec4 uCurve;   // corner blend, inset, ovalization
uniform vec4 uLight;   // rim height, color bias, key and diffuse cosines
uniform vec3 uShadow;  // radius, premultiplied opacity, rim cosine
float sat(float x) { return clamp(x,0.,1.); }
vec2 unit(vec2 v) { return v * inversesqrt(max(dot(v,v),1e-10)); }
float sdf(vec2 p) {
  vec2 delta = abs(p) - uBox.xy;
  vec2 u = max(vec2(0.), 1. + delta/uBox.z);
  float t = min(u.x,u.y) / max(1e-6,max(u.x,u.y));
  float m = length(u);
  float k = (((3.1560099125-.926054*t)*t-3.6412200928)*t+1.2680300474)*t+.2685309947;
  float continuous = m-1./(1.-t*t*sat(m)*k);
  float circle = (length(max(vec2(0.),delta+uBox.w))-uBox.w)/uBox.z;
  float blend = mix(uCurve.x,uCurve.y,sat(.5+(u.y>u.x?1.:-1.)*(t-1.)));
  return min(0.,max(delta.x,delta.y)+uCurve.z)+uBox.z*mix(continuous,circle,blend);
}
float falloff(float x) {
  float t = clamp(x,-2.,2.), s = t*t;
  return sat(.5+t*(((.002954483*s-.034454346)*s+.16821289)*s-.560546875));
}
float response(float angle,float spread,float band,float bias) {
  float lobe = sat((angle-spread)/(1.-spread))*band;
  return lobe/(1.+bias*(1.-lobe));
}
vec4 glassLight(float d,float shifted,vec2 n,float strength) {
  float aa = max(fwidth(d),.0001);
  float cov = sat(.5-d/aa);
  float alpha = uShadow.y*falloff(shifted/uShadow.x)*(1.-cov);
  float ring = .06*cov*sat(falloff(shifted*.7071/5.)-falloff((shifted+4.)*.7071/5.));
  alpha = mix(alpha,1.,ring);
  float band = (1.-cov)*sat(.5+(uLight.x-d)/aa);
  float rim = response(n.x,uShadow.z,band,.5)+response(-n.x,uShadow.z,band,.5);
  alpha = mix(alpha,1.,-uLight.y*strength*rim*(3.-2.*.92));
  float key = cov*(d > -1. ? 1.-.75*sat(-d) : 0.)*sat(.5+(1.+d)/aa);
  float diffuse = cov*sat(1.+d/8.)*sat(.5+(8.+d)/aa);
  float lobe = response(n.y,uLight.z,key,0.)+response(n.y,uLight.w,diffuse,1./.075-2.);
  float light = sat(lobe)*min(1.,(.147-.088*.9)/.1);
  return vec4(vec3(light),mix(alpha,1.,light));
}
vec2 glassNormal(vec2 p) {
  vec2 q = abs(p)-uBox.xy+uCurve.z;
  vec2 n = max(vec2(0.),q);
  n = dot(n,n)>0. ? unit(n) : (q.x>q.y ? vec2(1.,0.) : vec2(0.,1.));
  return unit(mix(n,unit(abs(p)*vec2(1.,uBox.x/uBox.y)),uCurve.w));
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uCanvas;
uniform vec3 uExpand;
out vec4 color;
${GLASS_GLSL}
void main() {
  // Readback starts at row zero, so increasing fragment y is down in the 2D texture.
  vec2 p = (gl_FragCoord.xy-.5*uCanvas.xy)*uCanvas.zw;
  p += clamp(p/uExpand.z,-1.,1.) * uExpand.xy;
  color = glassLight(sdf(p),sdf(p-vec2(0.,8.)),glassNormal(p),1.);
}`;

// Only one shared offscreen context. Never attach a WebGL canvas to a menu or button.
let gpu, encoder, listening = false, unavailable = false;
const textures = new Map();
const images = new Map();
const MAX_BYTES = 4 * 1024 * 1024;
let resident = 0;

function bindGlass(gl, u, g) {
  gl.uniform4f(u.uBox, g.width / 2, g.height / 2, g.extent, g.r);
  gl.uniform4f(u.uCurve, g.bx, g.by, g.inset, g.oval);
  gl.uniform4f(u.uLight, g.rim, g.bias, g.key, g.diffuse);
  gl.uniform3f(u.uShadow, g.shadow, g.opacity, g.side);
}

function draw(api, g, width, height) {
  if (!gpu) {
    const canvas = api.createOffscreenCanvas({ type: 'webgl', width, height });
    const gl = canvas.getContext('webgl2', CONTEXT_OPTIONS);
    if (!gl) throw new Error('No WebGL2');
    gpu = { canvas, gl };
    if (!gl.getParameter(gl.ALPHA_BITS)) throw new Error('No transparent WebGL2');
    gpu = { canvas, gl, ...makeProgram(gl, FRAGMENT, {}) };
  }
  const { gl, canvas, program, uniforms: u } = gpu;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  gl.viewport(0, 0, width, height);
  gl.useProgram(program);
  const w = g.atlas || g.width, h = g.atlas || g.height;
  gl.uniform4f(u.uCanvas, width, height, (w + 2 * g.pad) / width, (h + 2 * g.pad) / height);
  gl.uniform3f(u.uExpand, (g.width - w) / 2, (g.height - h) / 2, g.span || 1);
  bindGlass(gl, u, g);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const bytes = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  if (gl.getError() !== gl.NO_ERROR || gl.isContextLost?.() || !bytes.some(value => value)) {
    throw new Error('Glass readback failed');
  }
  return bytes;
}

function releaseTextures() {
  textures.clear();
  resident = 0;
  if (gpu) {
    const { gl, program } = gpu;
    gpu = null;
    try {
      if (program) gl.deleteProgram(program);
      gl.getExtension?.('WEBGL_lose_context')?.loseContext();
    } catch (_) { /* A lost context can already have released its objects. */ }
  }
}

function release() {
  images.clear();
  encoder = null;
  releaseTextures();
}

function textureKey(g) {
  return [g.width, g.height, g.pixel, g.r, g.atlas, g.span].join('/');
}

function texture(api, g) {
  const w = (g.atlas || g.width) + 2 * g.pad, h = (g.atlas || g.height) + 2 * g.pad;
  const key = textureKey(g);
  if (textures.has(key)) {
    const hit = textures.get(key);
    textures.delete(key);
    textures.set(key, hit);
    return hit;
  }
  let bytes, width, height;
  // The outer stroke is only 1.6 physical pixels at 3x. Keep its sampling
  // grid identical when an iOS client falls back to the CPU.
  const ratio = Math.min(1 / g.pixel, 4, Math.sqrt(800000 / (w * h)), 2048 / Math.max(w, h));
  width = Math.max(1, Math.round(w * ratio));
  height = Math.max(1, Math.round(h * ratio));
  if (!unavailable) {
    try { bytes = draw(api, g, width, height); }
    catch (_) { unavailable = true; releaseTextures(); }
  }
  if (!bytes) {
    bytes = raster(g, width, height);
  }
  // WebGL and the CPU reference both produce premultiplied colour. ImageData
  // expects straight channels. The mask has neutral RGB even at subpixel edges.
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i]) bytes[i] = bytes[i + 1] = bytes[i + 2] = Math.round(bytes[i] * 255 / bytes[i + 3]);
  }
  const entry = { width, height, bytes };
  while (textures.size >= 6 || resident + bytes.length > MAX_BYTES) {
    const oldest = textures.keys().next().value;
    resident -= textures.get(oldest).bytes.length;
    textures.delete(oldest);
  }
  resident += bytes.length;
  textures.set(key, entry);
  return entry;
}

// Encode the same pixels as the original 2D putImageData layer, off the
// visible tree. A native canvas in a transformed WebView can lag its parent.
function encode(api, layer) {
  try {
    if (!encoder) encoder = api.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
    if (typeof encoder.toDataURL === 'function') {
      const { width, height, bytes } = layer;
      encoder.width = width;
      encoder.height = height;
      const ctx = encoder.getContext('2d');
      const image = ctx.createImageData(width, height);
      image.data.set(bytes);
      ctx.putImageData(image, 0, 0);
      const png = encoder.toDataURL('image/png');
      if (png?.startsWith('data:image/png;base64,') && png.length < 256 * 1024) return png;
    }
  } catch (_) { /* Some base libraries only provide the drawing API. */ }
  if (!api.arrayBufferToBase64) return '';
  return 'data:image/png;base64,' + api.arrayBufferToBase64(edgePng(layer));
}

function edgeImage(api, g) {
  if (!api?.createOffscreenCanvas && !api?.arrayBufferToBase64) return '';
  const key = textureKey(g);
  if (images.has(key)) return images.get(key);
  try {
    if (!listening && typeof api.onMemoryWarning === 'function') {
      api.onMemoryWarning(release);
      listening = true;
    }
    const png = encode(api, texture(api, g));
    if (!png || png.length > 256 * 1024) return '';
    if (images.size >= 6) images.delete(images.keys().next().value);
    images.set(key, png);
    return png;
  } catch (_) {
    return '';
  }
}

module.exports = { GLASS_GLSL, bindGlass, texture, edgeImage, release };
