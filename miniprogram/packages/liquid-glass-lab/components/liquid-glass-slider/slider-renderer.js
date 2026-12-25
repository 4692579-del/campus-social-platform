const { makeProgram, checkError, createWebglHost } = require('../../../../utils/liquid-glass-lens');
const { controlFragment, setLensUniforms } = require('../../../../utils/motion/lens-optics');

// Slider glass uses the small material, no chromatic aberration and no background warp.
const SLIDER_FRAG = controlFragment(`
uniform vec4 uTrack; // leading x, width, height, filled length
uniform float uSnapped;

vec4 backdrop(vec2 p) {
  vec2 local = p - vec2(uTrack.x, uLayout.y*.5);
  float d = capsule(local - vec2(.5*uTrack.y,0.), uTrack.yz);
  float mask = sat(.5 - d/uCanvas.x);
  float r = min(uTrack.w,uTrack.z)*.5;
  vec2 edge = abs(local - vec2(.5*uTrack.w,0.)) - vec2(uTrack.w,uTrack.z)*.5 + r;
  float fillD = length(max(edge,0.)) + min(max(edge.x,edge.y),0.) - r;
  float filled = uTrack.w > 0. ? sat(.5 - fillD/uCanvas.x) : 0.;
  vec4 bar = mask * mix(vec4(0.,0.,0.,.1),vec4(0.,136./255.,1.,1.),filled);
  vec2 mark = uLayout.xy*.5 + vec2(0.,12.5*uLayout.w);
  float dotMask = sat(.5-(length(p-mark)-2.5*uLayout.w)/uCanvas.x);
  vec3 tint = mix(vec3(198.,198.,200.), vec3(140.,153.,174.), uSnapped)/255.;
  return over(vec4(tint,1.)*dotMask, bar);
}
vec4 resting(vec2 p) { return vec4(1.); }
vec4 material(vec2 p, vec2 q, vec2 normal, float shift, float depth, float m, float lift) {
  vec4 base = backdrop(p + normal * uFlex.xy * shift);
  return mix(mix(vec4(1.),base,lift),vec4(1.),.1*lift*lift);
}`, false);

function createSliderLens(gl) {
  const report = { status: '待绘制', draws: 0 };
  const { program, uniforms: u } = makeProgram(gl, SLIDER_FRAG, report);
  return {
    report: () => report,
    draw(width, height, scene) {
      const track = scene.frame.track;
      gl.useProgram(program);
      setLensUniforms(gl, u, width, height, scene);
      gl.uniform4f(u.uTrack, track.x, track.w, track.h, track.fill);
      gl.uniform1f(u.uSnapped, scene.snapped ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      report.draws++;
      report.status = '成功';
      return true;
    },
    dispose() { gl.deleteProgram(program); },
  };
}

function createSliderWebgl(node) {
  return createWebglHost(node, {
    createLens: createSliderLens,
    isValidArgs: scene => !!scene?.frame,
    buildKey: scene => JSON.stringify([scene.frame.lens, scene.frame.track, scene.snapped, scene.rpx]),
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createSliderWebgl, SLIDER_FRAG };
