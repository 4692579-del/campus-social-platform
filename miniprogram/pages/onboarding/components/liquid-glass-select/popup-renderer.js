const { createWebglHost, makeProgram, checkError, GLASS_SURFACE_HELPERS_GLSL } = require('../../../../utils/liquid-glass-lens');

// GlassPopup's rounded-box distance and melt/neck field (MIT, see LICENSE.txt).
// The onboarding backdrop is the page's flat color. Its samples are identical
// at every offset, so this surface can compose the same tint over the page.
const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uPixelsPerCss;
uniform float uHeight;
uniform vec4 uBody;
uniform vec3 uDrop;
uniform vec4 uBlob;
uniform vec4 uShape;
uniform vec2 uNeck;
uniform vec3 uMaterial;
uniform vec4 uRim;
uniform float uSideEdgeStrength;
uniform float uSeparateFill;
uniform vec4 uGlow;
uniform vec2 uLayer;
out vec4 outColor;

float sdRoundRect(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

${GLASS_SURFACE_HELPERS_GLSL}

float melt(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0);
  return mix(a, b, h) - k * h * (1.0 - h);
}

float field(vec2 p) {
  vec2 local = p - uBody.xy;
  float body = sdRoundRect(local, uBody.zw, uShape.x);
  if (uDrop.y > 0.0) {
    float drop = length(p - vec2(uDrop.x, uBody.y)) - uDrop.y;
    body = melt(drop, body, max(uDrop.z, 1e-3));
  }
  if (uShape.z <= 0.0) return body;
  float blob = sdRoundRect(p - uBlob.xy, uBlob.zw, uShape.y);
  if (uLayer.x > 0.5) return min(body, blob);
  float neck = local.x / uShape.w;
  float k = uShape.z * exp(0.2 - sqrt(neck * neck + 0.04));
  float back = smoothstep(-uBody.w, -uBody.w + 2.0 * uBody.w * max(uNeck.y, 0.01), local.y * sign(uBlob.y - uBody.y));
  return melt(blob, body, max(k * mix(1.0, back, uNeck.x), 1e-3));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y) / uPixelsPerCss;
  float dist = field(p);
  float aa = max(fwidth(dist), 1e-4);
  float cover = 1.0 - smoothstep(-aa, aa, dist);
  float body = sdRoundRect(p - uBody.xy, uBody.zw, uShape.x);
  float blob = sdRoundRect(p - uBlob.xy, uBlob.zw, uShape.y);
  bool detachedCard = uLayer.x > 0.5 && blob < body;
  float panel = uShape.z > 0.0 ? smoothstep(-2.0, 8.0, body) : 0.0;
  if (detachedCard) panel = 1.0;

  vec4 fill = vec4(uMaterial.x * (1.0 - uSeparateFill));
  if (cover > 0.0) {
    float depth = max(-dist, 0.0);
    vec2 delta = vec2(field(p + vec2(0.5, 0.0)) - field(p - vec2(0.5, 0.0)),
                    field(p + vec2(0.0, 0.5)) - field(p - vec2(0.0, 0.5)));
    vec2 normal = delta / max(length(delta), 1e-4);
    float y = clamp((p.y - uBody.y) / (2.0 * uBody.w) + 0.5, 0.0, 1.0);
    float baseEdge = mix(0.042, 0.068, y);
    float sideEdge = 0.105 * abs(normal.x) * (1.0 - uMaterial.y) * uSideEdgeStrength;
    float darkEdge = baseEdge + sideEdge;
    float lineWidth = mix(uRim.x, 0.3, panel);
    float outline = (1.0 - smoothstep(lineWidth - aa, lineWidth + aa, depth)) * mix(darkEdge, 0.08, panel);
    float light = mix(uRim.y, uRim.z, smoothstep(-0.1, 0.1, normal.y));
    float rimDistance = (depth - uRim.x - 0.45) / 0.85;
    float sheen = light * exp(-0.5 * rimDistance * rimDistance) * abs(normal.y) * (1.0 - panel);
    float sideShade = mix(1.0, mix(0.55, 1.0, uSideEdgeStrength), normal.x * normal.x);
    float shade = uRim.w * 0.038 * exp(-depth / 4.0) * (1.0 - panel) * sideShade;
    fill = vec4(TAB_SHADOW_COLOR * shade, shade) + fill * (1.0 - shade);
    fill = vec4(vec3(sheen), sheen) + fill * (1.0 - sheen);
    fill = vec4(0.0, 0.0, 0.0, outline) + fill * (1.0 - outline);
    vec2 glowOffset = (p - uGlow.xy) / max(uGlow.z, 1.0);
    float glow = uGlow.w * exp(-dot(glowOffset, glowOffset)) * (detachedCard ? uLayer.y : 1.0);
    float glowAlpha = (1.0 - exp(-glow)) * 0.12;
    fill = vec4(vec3(glowAlpha), glowAlpha) + fill * (1.0 - glowAlpha);
  }
  // Match the site's card shadow envelope: it follows the panel from the first stretch.
  float cardShadow = uShape.z > 0.0
    ? uMaterial.z * (0.105 * gaussianCdf(-2.0 * sdRoundRect(p - uBlob.xy - vec2(0.0, 20.0), uBlob.zw, uShape.y) / 48.0)
      + 0.045 * gaussianCdf(-2.0 * sdRoundRect(p - uBlob.xy - vec2(0.0, 3.0), uBlob.zw, uShape.y) / 10.0))
    : 0.0;
  fill *= cover;
  outColor = fill + vec4(0.0, 0.0, 0.0, cardShadow * (1.0 - cover));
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
      const { body, droplet, parted, outside, light, separateFill, sideEdgeStrength = 1 } = shape;
      const blob = shape.blob;
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform2f(uniforms.uPixelsPerCss, width / layout.canvasWidth, height / layout.canvasHeight);
      gl.uniform1f(uniforms.uHeight, height);
      gl.uniform4f(uniforms.uBody, body.x, body.y, body.hx, body.hy);
      gl.uniform3f(uniforms.uDrop, droplet?.x || 0, droplet?.radius || 0, droplet?.softness || 0);
      gl.uniform4f(uniforms.uBlob, blob?.x || 0, blob?.y || 0, blob?.hx || 0, blob?.hy || 0);
      gl.uniform4f(uniforms.uShape, body.radius, blob?.radius || 0, blob?.softness || 0, blob?.neck || 1);
      gl.uniform2f(uniforms.uNeck, blob?.fade || 0, blob?.reach || 0);
      gl.uniform3f(uniforms.uMaterial, material.backdropOpacity / 100, material.edgeOutlineKeep / 100, outside);
      gl.uniform4f(uniforms.uRim, material.edgeWidth, material.topHighlight / 100, material.bottomHighlight / 100, material.shadowStrength / 100);
      gl.uniform1f(uniforms.uSideEdgeStrength, sideEdgeStrength);
      gl.uniform1f(uniforms.uSeparateFill, separateFill ? 1 : 0);
      gl.uniform4f(uniforms.uGlow, light?.x || 0, light?.y || 0, light?.radius || 1, light?.intensity || 0);
      gl.uniform2f(uniforms.uLayer, parted ? 1 : 0, light?.reachesPanel ? 1 : 0);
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
    // Reuse the preserved buffer when only the option text or its opacity changes.
    buildKey({ layout, shape, material }) {
      const { body, blob, droplet, parted, outside, light, separateFill, sideEdgeStrength = 1 } = shape;
      return [
        layout.canvasWidth, layout.canvasHeight,
        body.x, body.y, body.hx, body.hy, body.radius,
        droplet?.x, droplet?.radius, droplet?.softness,
        blob?.x, blob?.y, blob?.hx, blob?.hy, blob?.radius, blob?.softness, blob?.neck, blob?.fade, blob?.reach,
        material.backdropOpacity, parted, material.edgeOutlineKeep, outside,
        material.edgeWidth, material.topHighlight, material.bottomHighlight, material.shadowStrength, sideEdgeStrength, separateFill,
        light?.x, light?.y, light?.radius, light?.intensity, light?.reachesPanel,
      ].join('|');
    },
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createPopupRenderer };
