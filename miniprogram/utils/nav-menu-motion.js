const { navMenuLayout, menuMaterial } = require('./post-menu-motion');
const { sat, regularGlass } = require('./regular-glass/material');
const { distance } = require('./regular-glass/field');

const DURATION = 500;
const PAD = 32;
const MENU_RADIUS = 32;
const N = 36;
// 30 Hz, mirrored. Body width/height above the button diameter, centre travel,
// corner roundness, remaining button radius, button lift, edge texture weight.
const rest = [0,0,0,0,1,1,0,1];
const full = [1,1,1,1,0,0,0,0];
const opening = [
  rest, rest, [0,0,0,0,1,1,0,.89],
  [.017,.04,.19,.57,1,.96,0,.18],
  [.19,.31,.43,1.02,1,.69,0,0],
  [.445,.68,.68,1.46,1,0,0,0],
  [.69,.93,.84,1.52,.98,0,0,0],
  [.88,1.06,.95,1.38,.84,0,0,0],
  [.99,1.105,1,1.235,.52,0,0,0],
  [1.021,1.08,1.018,1.13,.26,0,0,0],
  [1.026,1.05,1.02,1.074,.1,0,0,0],
  [1.018,1.025,1.014,1.028,.03,0,0,0],
  [1.01,1.008,1.008,1.004,0,0,0,0],
  [1.004,1.003,1.003,.996,0,0,0,0],
  [1.001,1,1,.998,0,0,0,0], full,
];
const closing = [
  full, [.93,1,.96,1.14,.2,0,0,0], [.70,.86,.78,1.27,.55,0,0,0],
  [.47,.66,.64,1.32,.84,0,-.06,0],
  [.315,.48,.49,1.11,.97,.56,-.14,0],
  [.216,.34,.37,.96,1,.68,-.21,0],
  [.119,.181,.246,.7,1,.81,-.24,.04],
  [.041,.05,.13,.37,1,.92,-.21,.22],
  [-.035,-.043,.014,-.09,1,.98,-.17,.65],
  [0,0,0,0,1,1,-.12,1], [0,0,0,0,1,1,-.075,1],
  [0,0,0,0,1,1,-.043,1], [0,0,0,0,1,1,-.021,1],
  [0,0,0,0,1,1,-.009,1], [0,0,0,0,1,1,-.002,1], rest,
];

function layout(api, data, fullHeight = 120, preferredWidth = 180) {
  const box = navMenuLayout(api, data, fullHeight, preferredWidth);
  const { diameter: d, width, height, originX, originY } = box;
  box.material = '--lens-d:' + d + 'px;--menu-w:' + width + 'px;--menu-h:' + height
    + 'px;--ox:' + (originX + PAD) + 'px;--oy:' + (originY + PAD) + 'px;';
  return box;
}

function paint(api, { diameter: d }) {
  return menuMaterial(api, { width: d, height: d, radius: Infinity });
}

function menuPaint(api, { width, height }) {
  return menuMaterial(api, { width, height, radius: MENU_RADIUS })
    .replace(/(^|;)--/g, '$1--menu-');
}

function support(glass, a, b) {
  const w = glass.width / 2, h = glass.height / 2;
  const project = angle => {
    const dx = w * Math.cos(angle), dy = h * Math.sin(angle);
    let lo = 0, hi = 2;
    for (let j = 0; j < 18; j++) {
      const m = (lo + hi) / 2;
      if (distance(glass, dx * m, dy * m) <= 0) lo = m;
      else hi = m;
    }
    const x = dx * lo, y = dy * lo;
    return { extent: a * x + b * y, cross: a * y - b * x };
  };
  let lo = 0, hi = Math.PI / 2;
  for (let i = 0; i < 20; i++) {
    const m1 = lo + (hi - lo) * .381966;
    const m2 = hi - (hi - lo) * .381966;
    if (project(m1).extent < project(m2).extent) lo = m1;
    else hi = m2;
  }
  return project((lo + hi) / 2);
}

// Sample across the line joining the two centres. Unlike a radial trace this
// can follow both sides of a narrow waist even when the neck is concave.
function shape(box, [sx,sy,tx,ty,round,source,lift,weight]) {
  const { diameter: d, width, height, originX, originY } = box;
  const w = (d + (width-d)*sx)/2, h = (d + (height-d)*sy)/2;
  // Follow the growing body, but keep the extra stretch on the scale of
  // the button. Tall menus otherwise pull a long stem out of the lens.
  const travel = height/2-originY;
  const stretch = height <= 120 ? travel : Math.min(travel, 1.45*d);
  const u = (width/2-originX)*tx;
  const v = sx ? travel*sy + stretch*(ty-sy) - d*lift : 0;
  const radius = Math.min(w,h), r = radius*round + Math.min(radius,MENU_RADIUS)*(1-round);
  const glass = regularGlass(2*w, 2*h, 1, 8, r);
  const tip = source*d/2;
  const len = Math.hypot(u,v);
  const offset = d*lift;
  const x0 = originX + PAD, y0 = originY + PAD + offset;
  const points = [];
  // A fixed axis keeps vertices paired when the two centres coincide.
  const a = .52, b = Math.sqrt(1-a*a);
  const along = a*u+b*v, across = a*v-b*u;
  const { extent, cross } = support(glass, a, b);
  const join = Math.min(tip*.78, len*.36);
  const smooth = (p,q,k) => Math.min(p,q) - Math.max(0,k-Math.abs(p-q))**2/(4*k);
  function field(x,y) {
    const body = distance(glass, Math.abs(x-u), Math.abs(y-v));
    if (!tip || !len) return body;
    const t = Math.max(0, Math.min(1, (x*u+y*v)/(len*len)));
    const neck = Math.sqrt((x-u*t)**2+(y-v*t)**2) - tip*(.56+.34*t);
    const head = Math.sqrt(x*x+y*y)-tip;
    return smooth(body,smooth(head,neck,join),join);
  }
  const lo = tip ? Math.min(-tip,along-extent) : along-extent;
  const hi = Math.max(tip,along+extent);
  for (let i=0; i<=N; i++) {
    const s = lo+(hi-lo)*(.5-.5*Math.cos(i*Math.PI/N));
    // Interpolate along the convex body's support chord for an interior seed.
    const k = Math.max(-1, Math.min(1, (s-along)/Math.max(.001,extent)));
    const mid = across + k*cross;
    const axis = across * Math.max(0, Math.min(1,s/Math.max(.001,along)));
    const value = t => field(a*s-b*t,b*s+a*t);
    const base = tip && value(axis)<value(mid) ? axis : mid;
    for (const sign of [1,-1]) {
      let inside = base, outside = base + sign*(width+height);
      for (let j=0; j<15; j++) {
        const t = (inside+outside)/2;
        if (value(t)<=0) inside = t;
        else outside = t;
      }
      points[sign===1 ? i : 2*N+1-i] = [x0+a*s-b*inside, y0+b*s+a*inside];
    }
  }
  points.pop();
  points.splice(N+1,1);
  const centerY = v + offset;
  const body = [d/2+centerY-h, d/2-u-w, d/2-centerY-h, d/2+u-w, r];
  const menu = source ? 0 : Math.round(sat((.45 - round) / .4) * 1000) / 1000;
  return { points, weight, menu, offset, body };
}

function mix(a,b,t) {
  const lerp = (x,y) => x+(y-x)*t;
  return {
    body: a.body.map((v,i) => lerp(v,b.body[i])),
    points: a.points.map(([x,y],i) => [lerp(x,b.points[i][0]),lerp(y,b.points[i][1])]),
    weight: lerp(a.weight,b.weight), menu: lerp(a.menu,b.menu), offset: lerp(a.offset,b.offset),
  };
}

const px = n => Math.round(n*100)/100+'px';
function frame({ points, weight, menu, offset, body }, i) {
  const path = list => list.map(([x,y]) => px(x)+' '+px(y)).join(',');
  const outer = points.map(([x,y],j) => {
    const p = points[(j+points.length-1)%points.length], q = points[(j+1)%points.length];
    const dx = q[0]-p[0], dy = q[1]-p[1];
    const factor = .64 / Math.max(.001, Math.hypot(dx,dy));
    return [x-dy*factor, y+dx*factor];
  });
  return '--b'+i+':'+body.slice(0,4).map(px).join(' ')+';--c'+i+':'+px(body[4])+';'
    +'--p'+i+':'+path(points)+';--q'+i+':'+path([points[0],...outer,outer[0]])
    +';--o'+i+':'+weight+';--m'+i+':'+Math.round(menu*1000)/1000+';--y'+i+':'+px(offset)+';';
}
function build(box) {
  const idle = frame(shape(box, rest), 0);
  let entry, open, exit;
  function prepare() {
    if (entry) return;
    entry = opening.map(pose => shape(box, pose));
    open = entry.map(frame).join('');
  }
  function close(elapsed) {
    prepare();
    if (elapsed >= DURATION && exit) return exit;
    const index = Math.max(0, Math.min(15, elapsed * 15 / DURATION));
    const n = Math.min(14, Math.floor(index));
    const from = mix(entry[n], entry[n+1], index-n);
    const result = closing.map((pose, i) => {
      if (!i) return frame(from, i);
      if (index >= 9) return frame(shape(box, pose), i);
      // A short tap retraces only the portion that was actually visible.
      const t = index * Math.max(0, 1 - i/9) ** 2;
      const k = Math.floor(t);
      return frame(mix(entry[k], entry[k+1], t-k), i);
    }).join('');
    if (index >= 15) exit = result;
    return result;
  }
  return { idle, get open() { prepare(); return open; }, close };
}

module.exports = { layout, paint, menuPaint, build, DURATION, MENU_RADIUS };
