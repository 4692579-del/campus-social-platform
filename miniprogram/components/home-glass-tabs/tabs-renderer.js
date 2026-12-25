const { makeProgram, checkError, createWebglHost } = require('../../utils/liquid-glass-lens');
const { controlFragment, setLensUniforms } = require('../../utils/motion/lens-optics');
const { GLASS_GLSL, bindGlass } = require('../../utils/regular-glass/renderer');
const { regularGlass } = require('../../utils/regular-glass/material');
const { textTextureSize, buildTabsTexture } = require('./tabs-texture');

// Two cached label atlases are sampled through the projected lens cutout.
// UiUi Control glass uses a displaced background and a separate content portal.
const TABS_FRAG = controlFragment(`
// Keep the shared regular-glass lighting in the same coordinate space as the lens.
#define sat glassSat
${GLASS_GLSL}
#undef sat
uniform bool uGlassTrack;
uniform sampler2D uBg;
uniform sampler2D uActive;

vec4 track(vec2 p) {
  float d = capsule(p - uLayout.xy * .5, uLayout.xy);
  if (uGlassTrack) {
    vec2 q = p - uLayout.xy * .5;
    float shifted = capsule(q - vec2(0.,8.), uLayout.xy);
    return glassLight(d, shifted, glassNormal(q), 1.);
  }
  float a = .12 * sat(.5 - d / uCanvas.x);
  return vec4(vec3(118.,118.,128.) * (a/255.), a);
}
vec2 uv(vec2 p) { return vec2(p.x/uLayout.x, 1. - p.y/uLayout.y); }
vec4 backdrop(vec2 p) { return over(texture(uBg, uv(p)), track(p)); }
vec4 selection() {
  return uGlassTrack ? vec4(vec3(118.,118.,128.) * (.14/255.), .14) : vec4(1.);
}
vec4 resting(vec2 p) { return over(texture(uActive, uv(p)), selection()); }

vec4 sampleRefractedText(vec2 p, vec2 offset) {
  // Both atlases contain black label masks. Split the five IPR taps by channel.
  float b = texture(uActive, uv(p-offset)).a;
  float bg = texture(uActive, uv(p-.5*offset)).a;
  float g = texture(uActive, uv(p)).a;
  float rg = texture(uActive, uv(p+.5*offset)).a;
  float r = texture(uActive, uv(p+offset)).a;
  vec3 absorption = vec3(.65*r+.35*rg, .25*bg+.5*g+.25*rg, .65*b+.35*bg);
  float a = max(absorption.r, max(absorption.g, absorption.b));
  return vec4(a-absorption, a);
}
vec4 material(vec2 p, vec2 q, vec2 normal, float shift, float depth, float m, float lift) {
  vec2 axis = normal * uFlex.xy;
  vec2 glass = p + shift * axis;
  vec2 radial = unitVector(q * vec2(1., uLens.z/uLens.w));
  vec2 warp = unitVector(normal + radial) * uFlex.xy * (9.*uFlex.z*bevel(depth,36.));
  vec4 face = mix(selection(), mix(track(glass), track(glass + warp), lift), lift);
  // The material map samples the already displaced content portal.
  vec2 local = q - normal * (.2*m*lift*bevel(depth,.16*m));
  vec2 n = unitVector(spine(local, uLens.zw));
  vec2 oval = unitVector(local * vec2(1.,uLens.z/uLens.w));
  vec2 bend = unitVector(oval+n) * (17.5*lift*bevel(-capsule(local,uLens.zw),11.2));
  vec2 samplePoint = uLens.xy + (local-bend)*uFlex.xy;
  float angle = radians(mix(90.,-15.,lift));
  vec2 dispersionAxis = vec2(-normal.y, normal.x)*cos(angle) + normal*sin(angle);
  vec2 offset = dispersionAxis * (m/19.) * lift * bevel(depth - m/1.8*lift, 6.6*(1.-lift));
  // IPR edgeFade spans [-14*lift,0], opacity 1 -> 1-lift.
  float edge = lift * sat(1. - depth / (14.*lift));
  vec4 label = texture(uActive, uv(samplePoint));
  if (edge > 0.) label = mix(label, sampleRefractedText(samplePoint, offset), edge);
  return over(label, face);
}`, true);

function createTabsLens(gl) {
  const report = { status: '正在初始化', stage: '编译与链接', programs: {}, draws: 0, textureUploads: 0 };
  let lens, textures, vao, textureKey, glass;
  try {
    lens = makeProgram(gl, TABS_FRAG, report.programs.lens = {});
    report.stage = '分配资源';
    textures = ['idle', 'active'].map(() => gl.createTexture());
    vao = gl.createVertexArray();
    if (textures.some(t => !t) || !vao) throw new Error('纹理或 VAO 创建失败');
    report.status = '待绘制';
  } catch (error) {
    report.status = '失败';
    report.reason = error.message || String(error);
  }

  function draw(width, height, scene, api) {
    if (!textures || textures.some(t => !t) || !vao || !lens) return false;
    try {
      report.stage = '上传纹理';
      const [texW, texH] = textTextureSize(width, height, scene);
      const labelsKey = (scene.tabs || []).map(tab => tab.label).join('|');
      const key = [texW, texH, scene.layoutWidth, scene.layoutHeight, scene.rpx, scene.glassTrack, labelsKey].join(':');
      if (textureKey !== key) {
        if (scene.glassTrack) {
          glass = regularGlass(scene.layoutWidth, scene.layoutHeight, width / scene.canvasWidth, undefined, Infinity);
        }
        const layers = ['idle', 'active'];
        textures.forEach((texture, index) => {
          gl.activeTexture(gl.TEXTURE0 + index);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const pixels = buildTabsTexture(width, height, scene, layers[index], api);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, texW, texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          checkError(gl);
          report.textureUploads++;
        });
        textureKey = key;
      }
      textures.forEach((texture, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
      report.stage = '绘制';
      gl.bindVertexArray(vao);
      gl.useProgram(lens.program);
      const u = lens.uniforms;
      gl.uniform1i(u.uGlassTrack, scene.glassTrack ? 1 : 0);
      if (scene.glassTrack) bindGlass(gl, u, glass);
      gl.uniform1i(u.uBg, 0);
      gl.uniform1i(u.uActive, 1);
      setLensUniforms(gl, u, width, height, scene);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      gl.bindVertexArray(null);
      report.draws++;
      report.status = '绘制通过';
      report.reason = '';
      return true;
    } catch (error) {
      gl.bindVertexArray(null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      report.status = '失败';
      report.reason = error.message || String(error);
      return false;
    }
  }

  return {
    draw,
    report: () => ({ ...report }),
    dispose() {
      if (vao) gl.deleteVertexArray(vao);
      for (const texture of textures || []) if (texture) gl.deleteTexture(texture);
      if (lens) gl.deleteProgram(lens.program);
    },
  };
}
function createTabsWebgl(node, api) {
  return createWebglHost(node, {
    createLens: createTabsLens,
    isValidArgs: scene => !!scene?.frame,
    buildKey: scene => JSON.stringify([scene.frame.lens, scene.selected, scene.glassTrack, scene.layoutWidth,
      scene.layoutHeight, scene.tabs.map(t => t.label)]),
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene, api),
  });
}

module.exports = { createTabsWebgl, TABS_FRAG };
