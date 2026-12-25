const { createWebglHost, makeProgram, checkError } = require('../../../../utils/liquid-glass-lens');
const { regularGlass, faceColor } = require('../../../../utils/regular-glass/material');
const { GLASS_GLSL, bindGlass } = require('../../../../utils/regular-glass/renderer');

// The onboarding page is flat #f2f2f6. Sample its colour through the shared
// transfer while the native glass layer cannot follow the moving contour.
const background = [242 / 255, 242 / 255, 246 / 255];
// GlassPopup melt field (MIT, LICENSE.txt) for the select and nickname button.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uPixelsPerCss;
uniform float uHeight;
uniform vec2 uCenter;
uniform vec3 uDrop;
uniform vec4 uFill;
uniform vec4 uBlob;
uniform vec4 uNeck;
uniform vec4 uPanel;
uniform float uSideEdgeStrength;
uniform vec4 uGlow;
out vec4 outColor;
${GLASS_GLSL}
float panelDistance(vec2 p) {
  vec2 q = abs(p-uBlob.xy)-uBlob.zw+uNeck.x;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-uNeck.x;
}
float melt(float a,float b,float k) {
  float h = sat(.5+.5*(a-b)/k);
  return mix(a,b,h)-k*h*(1.-h);
}
float field(vec2 p) {
  float body = sdf(p-uCenter);
  if (uDrop.y > 0.) {
    float drop = length(p-vec2(uDrop.x,uCenter.y))-uDrop.y;
    return melt(body,drop,max(.001,uDrop.z));
  }
  if (uNeck.y <= 0.) return body;
  float panel = panelDistance(p);
  if (uPanel.y > .5) return min(body,panel);
  vec2 local = p-uCenter;
  float neck = local.x/uNeck.z;
  float k = uNeck.y*exp(.2-sqrt(neck*neck+.04));
  float back = smoothstep(-uBox.y,-uBox.y+2.*uBox.y*max(uPanel.x,.01),local.y*sign(uBlob.y-uCenter.y));
  return melt(panel,body,max(.001,k*mix(1.,back,uNeck.w)));
}
void main() {
  vec2 p = vec2(gl_FragCoord.x,uHeight-gl_FragCoord.y)/uPixelsPerCss;
  float d = field(p);
  vec2 n = glassNormal(p-uCenter);
  if (uDrop.y > 0. || uNeck.y > 0.) {
    n = abs(unit(vec2(field(p+vec2(.5,0.))-field(p-vec2(.5,0.)),
                      field(p+vec2(0.,.5))-field(p-vec2(0.,.5)))));
  }
  float cover = sat(.5-d/max(fwidth(d),.0001));
  vec4 edge = glassLight(d,field(p-vec2(0.,8.)),n,uSideEdgeStrength);
  vec4 fill = cover*uFill;
  vec2 offset = (p-uGlow.xy)/max(1.,uGlow.z);
  bool detached = uPanel.y > .5 && panelDistance(p)<sdf(p-uCenter);
  float glow = cover*.12*(1.-exp(-uGlow.w*exp(-dot(offset,offset))*(detached ? uPanel.z : 1.)));
  // Fade only the temporary bridge material. The original touch light
  // continues independently underneath the measured regular-glass surfaces.
  outColor = vec4(glow)+(1.-glow)*(1.-uPanel.w)*(edge+fill*(1.-edge.a));
}`;

function createLens(gl) {
  const report = { status: '初始化', draws: 0 };
  const { program, uniforms } = makeProgram(gl, FRAGMENT, report);
  const vao = gl.createVertexArray();
  if (!vao) {
    gl.deleteProgram(program);
    throw new Error('Glass Select VAO 初始化失败');
  }
  return {
    report: () => report,
    draw(width, height, { layout, shape, material }) {
      const { body, droplet, light, separateFill, sideEdgeStrength = 1 } = shape;
      const blob = shape.blob;
      const dpr = width / layout.canvasWidth;
      const glass = regularGlass(body.hx * 2, body.hy * 2, dpr, material.backdropBlur, Math.max(.01, body.radius));
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform2f(uniforms.uPixelsPerCss, width / layout.canvasWidth, height / layout.canvasHeight);
      gl.uniform1f(uniforms.uHeight, height);
      bindGlass(gl, uniforms, glass);
      gl.uniform2f(uniforms.uCenter, body.x, body.y);
      gl.uniform3f(uniforms.uDrop, droplet?.x || 0, droplet?.radius || 0, droplet?.softness || 0);
      gl.uniform4f(uniforms.uBlob, blob?.x || 0, blob?.y || 0, blob?.hx || 0, blob?.hy || 0);
      gl.uniform4f(uniforms.uNeck, blob?.radius || 0, blob?.softness || 0, blob?.neck || 1, blob?.fade || 0);
      gl.uniform4f(uniforms.uPanel, blob?.reach || 0, shape.parted ? 1 : 0, light?.reachesPanel ? 1 : 0, shape.glassWeight || 0);
      if (separateFill) gl.uniform4f(uniforms.uFill, 0, 0, 0, 0);
      else gl.uniform4f(uniforms.uFill, ...faceColor(glass, background, background, background, 1), 1);
      gl.uniform1f(uniforms.uSideEdgeStrength, sideEdgeStrength);
      gl.uniform4f(uniforms.uGlow, light?.x || 0, light?.y || 0, light?.radius || 1, light?.intensity || 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      report.status = '已绘制';
      report.draws++;
      return true;
    },
    dispose() {
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}

function createPopupRenderer(node) {
  return createWebglHost(node, {
    createLens,
    isValidArgs: scene => Boolean(scene?.shape),
    buildKey({ layout, shape, material }) {
      const { body, droplet, blob, light, separateFill, sideEdgeStrength = 1 } = shape;
      return [
        layout.canvasWidth, layout.canvasHeight,
        body.x, body.y, body.hx, body.hy, body.radius,
        droplet?.x, droplet?.radius, droplet?.softness,
        blob?.x, blob?.y, blob?.hx, blob?.hy, blob?.radius, blob?.softness, blob?.neck, blob?.fade, blob?.reach, shape.parted,
        material.backdropOpacity, material.backdropBlur, sideEdgeStrength, separateFill, shape.glassWeight,
        light?.x, light?.y, light?.radius, light?.intensity, light?.reachesPanel,
      ].join('|');
    },
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createPopupRenderer };
