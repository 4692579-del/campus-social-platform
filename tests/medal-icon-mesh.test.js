const test = require('node:test');
const assert = require('node:assert/strict');
const paths = require('../miniprogram/packages/medal-wall/pages/index/medal-icon-paths');
const { buildMedalIconMesh, ARTWORK_SIZE } = require('../miniprogram/packages/medal-wall/pages/index/medal-icon-mesh');
const verticesFor = id => buildMedalIconMesh(id).vertices;

function coversArtworkPoint(mesh, x, y) {
  const u = x / 256, v = y / 256;
  for (let i = 0; i < mesh.length; i += 27) {
    if (mesh[i + 8] !== 5) continue;
    const cross = (a, b) => (mesh[b + 6] - mesh[a + 6]) * (v - mesh[a + 7]) -
      (mesh[b + 7] - mesh[a + 7]) * (u - mesh[a + 6]);
    if (cross(i, i + 9) <= 0 && cross(i + 9, i + 18) <= 0 && cross(i + 18, i) <= 0) return true;
  }
  return false;
}

test('十八枚勋章均有独立的顶面与实心挤出侧壁', () => {
  assert.equal(Object.keys(paths).length, 18);
  for (const id of Object.keys(paths)) {
    const { vertices: mesh, contourField } = buildMedalIconMesh(id);
    assert.equal(mesh.length % 27, 0, id);
    assert.ok(mesh.every(Number.isFinite), id);
    assert.equal(contourField.length, ARTWORK_SIZE ** 2, id);
    let walls = 0, faces = 0, bottom = Infinity, top = 0;
    for (let i = 0; i < mesh.length; i += 27) {
      if (mesh[i + 8] === 4) { walls++; bottom = Math.min(bottom, mesh[i + 2]); }
      if (mesh[i + 8] === 5) { faces++; top = mesh[i + 2]; }
    }
    assert.ok(walls > 0 && faces > 0, id);
    assert.ok(Math.abs(top - bottom - 0.056) < 0.00001, id);
  }
});

test('Cui 字标保留完整外弧、圆点和笔画间隔，盾牌深色斜边不会变成孔洞', () => {
  const wordmark = verticesFor('09');
  assert.equal(coversArtworkPoint(wordmark, 56, 127), true);
  assert.equal(coversArtworkPoint(wordmark, 190, 88), true);
  assert.equal(coversArtworkPoint(wordmark, 186, 98), true);
  assert.equal(coversArtworkPoint(wordmark, 83, 128), false);
  assert.equal(coversArtworkPoint(wordmark, 175, 137), false);
  const shield = verticesFor('16');
  assert.equal(coversArtworkPoint(shield, 110, 172), true);
  assert.equal(coversArtworkPoint(shield, 162, 94), true);
  assert.equal(coversArtworkPoint(shield, 123, 140), false);
});

test('细小的星星、圆点和原图中的真实镂空保留各自的轮廓', () => {
  const night = verticesFor('17');
  assert.equal(coversArtworkPoint(night, 154, 93), true);
  assert.equal(coversArtworkPoint(night, 173, 123), true);
  assert.equal(coversArtworkPoint(night, 139, 125), false);
  const badge = verticesFor('18');
  assert.equal(coversArtworkPoint(badge, 78, 89), true);
  assert.equal(coversArtworkPoint(badge, 176, 77), true);
  assert.equal(coversArtworkPoint(badge, 114, 107), false);
  assert.equal(coversArtworkPoint(badge, 141, 107), false);
  assert.equal(coversArtworkPoint(badge, 128, 107), true);
  const people = verticesFor('11');
  assert.equal(coversArtworkPoint(people, 159, 156), true);
  assert.equal(coversArtworkPoint(people, 164, 156), false);
  assert.equal(coversArtworkPoint(people, 170, 156), true);
});

test('边缘光照的距离场沿精确轮廓渐变并保留字标间隔', () => {
  const { contourField } = buildMedalIconMesh('09');
  const value = (x, y) => contourField[y * ARTWORK_SIZE + x];
  assert.ok(value(50, 127) < value(52, 127));
  assert.ok(value(52, 127) < 128);
  assert.ok(value(54, 127) > 128);
  assert.ok(value(57, 127) > value(54, 127));
  assert.ok(value(83, 128) < 128);
  assert.ok(value(190, 90) > 128);
  assert.equal(value(28, 100), 0);
});
