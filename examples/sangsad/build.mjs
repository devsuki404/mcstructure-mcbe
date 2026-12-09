// Jatiya Sangsad Bhaban (National Parliament of Bangladesh, Louis Kahn) at ~1 block = 1 m.
// Plan traced from the level-2 floor plan (x east, z south, origin = centre of the assembly chamber).
// Streams the build to the MCP in stages so it can be watched live in the viewer.
//   MCB_PORT=3518 node examples/sangsad/build.mjs [pause-ms]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PAUSE = Number(process.argv[2] ?? 2500);
const hash = (x, y, z) => { let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1103515245) >>> 0; return (h >>> 8) % 100; };

// ---------------------------------------------------------------- materials
const BAND = 'calcite';                       // white marble strips cast into the concrete
const GLASS = 'black_concrete';                // deep shadow inside the big openings
const concrete = (x, y, z) => (y % 5 === 1 ? BAND : hash(x, y >> 2, z) < 5 ? 'polished_andesite' : 'polished_diorite');
const roofing = (x, y, z) => { const h = hash(x, y, z); return h < 45 ? 'brown_terracotta' : h < 70 ? 'light_gray_terracotta' : h < 85 ? 'gray_terracotta' : 'polished_andesite'; };
const brick = (x, y, z) => { const h = hash(x, y, z); return h < 55 ? 'brick_block' : h < 75 ? 'granite' : h < 90 ? 'polished_granite' : 'red_terracotta'; };

// ---------------------------------------------------------------- voxel stage
let cur = new Map();
const key = (x, y, z) => `${x},${y},${z}`;
const put = (x, y, z, b) => cur.set(key(x, y, z), b);
const box = (x1, y1, z1, x2, y2, z2, b) => { for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) put(x, y, z, typeof b === 'function' ? b(x, y, z) : b); };

// ---------------------------------------------------------------- shapes: info(x,z) -> {d: depth inside, face, u}
const rect = (cx, cz, ang, a, b) => { // ang = direction of the outer face (deg, 0 = east, 90 = south)
  const nx = Math.cos(ang * Math.PI / 180), nz = Math.sin(ang * Math.PI / 180);
  return (x, z) => {
    const n = (x - cx) * nx + (z - cz) * nz, t = -(x - cx) * nz + (z - cz) * nx;
    const dn = a - Math.abs(n), dt = b - Math.abs(t);
    if (dn < -0.35 || dt < -0.35) return null;
    return dn <= dt ? { d: dn, face: n > 0 ? 'out' : 'in', u: t } : { d: dt, face: t > 0 ? 'right' : 'left', u: n };
  };
};
const circle = (cx, cz, r) => (x, z) => { const dist = Math.hypot(x - cx, z - cz); if (dist > r + 0.35) return null; return { d: r - dist, face: 'round', u: Math.atan2(z - cz, x - cx) * 180 / Math.PI, r }; };
const octagon = (R) => (x, z) => {
  let best = -1e9, k = 0;
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; const p = x * Math.cos(a) + z * Math.sin(a); if (p > best) { best = p; k = i; } }
  if (best > R + 0.35) return null;
  const a = k * Math.PI / 4; return { d: R - best, face: k, u: -x * Math.sin(a) + z * Math.cos(a) };
};

/** hollow volume with 3-thick walls; open(info,y) = recessed opening with dark glass behind it */
function volume(shape, y0, y1, { open = null, mat = concrete, roof = null, thick = 3.4 } = {}) {
  for (let x = -72; x <= 72; x++) for (let z = -72; z <= 92; z++) {
    const s = shape(x, z); if (!s) continue;
    for (let y = y0; y <= y1; y++) {
      if (s.d < thick) {
        if (open && open(s, y)) { if (s.d >= 2.4) put(x, y, z, GLASS); else cur.delete(key(x, y, z)); }
        else put(x, y, z, mat(x, y, z));
      } else if (roof !== null && y === roof) put(x, y, z, roofing(x, y, z));
    }
  }
}
// opening shapes in facade coordinates
const tri = (u, y, cu, y0, w, h) => y >= y0 && y <= y0 + h && Math.abs(u - cu) <= (w / 2) * (1 - (y - y0) / h);   // point up
const disc = (u, y, cu, cy, r) => Math.hypot(u - cu, y - cy) <= r;
const slot = (u, y, cu, hw, y0, y1) => Math.abs(u - cu) <= hw && y >= y0 && y <= y1;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;

// ---------------------------------------------------------------- stages
const stages = [];
const stage = (title, fn) => { cur = new Map(); fn(); stages.push([title, cur]); };

const W = 96, ZN = -128, ZS = 158;
const isLake = (x, z) => Math.abs(x) <= 88 && z >= -42 && z <= 99 && !(Math.abs(x) > 74 && z > 36 && z < 80);

stage('জমি আর লেক', () => {
  for (let x = -W; x <= W; x++) for (let z = ZN; z <= ZS; z++) {
    if (isLake(x, z)) { put(x, 0, z, hash(x, 0, z) < 50 ? 'clay' : 'dirt'); put(x, 1, z, 'water'); }
    else { put(x, 0, z, 'dirt'); put(x, 1, z, 'grass_block'); }
  }
});

stage('লেকের লাল ইটের পাড়', () => {
  for (let x = -W; x <= W; x++) for (let z = ZN; z <= 99; z++) {
    if (isLake(x, z)) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dz]) => isLake(x + dx, z + dz))) { put(x, 1, z, brick(x, 1, z)); put(x, 2, z, 'brick_slab'); }
  }
});

// assembly chamber (lower part, hidden inside the ring of blocks)
const chamber = octagon(26);
stage('কেন্দ্রের অষ্টভুজ অধিবেশন কক্ষ', () => volume(chamber, 2, 31, { open: (s, y) => slot(Math.abs(s.u), y, 5, 1, 6, 26) }));

stage('অধিবেশন কক্ষের আসন', () => {
  for (let x = -22; x <= 22; x++) for (let z = -22; z <= 22; z++) {
    const d = Math.hypot(x, z); if (d > 22) continue;
    put(x, 2, z, 'polished_andesite');
    if (d >= 6 && x > -4) { const tier = Math.floor((d - 6) / 3); for (let y = 3; y < 3 + tier; y++) put(x, y, z, 'spruce_planks'); put(x, 3 + tier, z, (Math.floor(d) % 3 === 0) ? 'red_wool' : 'red_carpet'); }
  }
  box(-14, 3, -4, -10, 4, 4, 'spruce_planks'); box(-14, 5, -1, -13, 7, 1, 'dark_oak_planks');
  for (let a = 0; a < 360; a += 45) put(Math.round(23 * Math.cos(a * Math.PI / 180)), 14, Math.round(23 * Math.sin(a * Math.PI / 180)), 'sea_lantern'); // set into the chamber wall
});

// ambulatory ring roof between the chamber and the outer blocks
stage('চারপাশের করিডোর আর ছাদ', () => {
  const ring = octagon(40);
  for (let x = -42; x <= 42; x++) for (let z = -42; z <= 42; z++) {
    const s = ring(x, z); if (!s || chamber(x, z)) continue;
    const stripe = Math.round(Math.abs(s.u)) % 4 === 0;
    put(x, 27, z, stripe ? 'calcite' : roofing(x, 27, z));
    if (s.d < 1.5) for (let y = 2; y <= 28; y++) put(x, y, z, concrete(x, y, z));
  }
});

// four diagonal office blocks
const officeOpen = (towardSouth) => (s, y) => {
  if (s.face === 'out') return tri(s.u, y, -7, 17, 8, 15) || tri(s.u, y, 7, 17, 8, 15) || slot(s.u, y, -7, 3.5, 4, 13) || slot(s.u, y, 7, 3.5, 4, 13) || slot(s.u, y, 0, 0.8, 4, 33);
  if (s.face === 'left' || s.face === 'right') return disc(s.u, y, 0, 15, 6.5) || tri(s.u, y, 0, 24, 6, 9);
  return false;
};
function officeBlock(cx, cz, ang, y0, y1) {
  const shape = rect(cx, cz, ang, 11, 14.5);
  volume(shape, y0, y1, { open: officeOpen(), roof: 34 });
  if (y1 >= 36) { // roof courts: low walls forming open squares
    const nx = Math.cos(ang * Math.PI / 180), nz = Math.sin(ang * Math.PI / 180);
    for (const [on, ot] of [[3, -7], [3, 7], [-5, 0]]) {
      const c = rect(cx + nx * on - nz * ot, cz + nz * on + nx * ot, ang, 3.8, 3.8);
      volume(c, 35, 36, { thick: 1.1 });
    }
  }
}
for (const [name, cx, cz, ang] of [['দক্ষিণ-পশ্চিম', -31, 34, 133], ['দক্ষিণ-পূর্ব', 31, 34, 47], ['উত্তর-পশ্চিম', -31, -32, 227], ['উত্তর-পূর্ব', 31, -32, 313]]) {
  stage(`${name} অফিস ব্লক (নিচের অংশ)`, () => officeBlock(cx, cz, ang, 2, 14));
  stage(`${name} অফিস ব্লক (মাঝের অংশ)`, () => officeBlock(cx, cz, ang, 15, 26));
  stage(`${name} অফিস ব্লক (ছাদ)`, () => officeBlock(cx, cz, ang, 27, 36));
}

// west wing: two big cylinders
const westOpen = (face) => (s, y) => {
  const d = angDiff(s.u, face), u = d * Math.PI / 180 * s.r;
  return tri(u, y, 0, 18, 13, 12) || (slot(u, y, 0, 5.5, 14, 17)) || slot(u, y, 0, 0.8, 3, 11);
};
stage('পশ্চিমের বৃত্তাকার ব্লক (নিচ)', () => { box(-52, 2, -8, -36, 20, 8, concrete); volume(circle(-50, -9, 10.5), 2, 18, { open: westOpen(200) }); volume(circle(-50, 9, 10.5), 2, 18, { open: westOpen(120) }); });
stage('পশ্চিমের বৃত্তাকার ব্লক (উপর)', () => { box(-52, 21, -8, -36, 33, 8, concrete); volume(circle(-50, -9, 10.5), 19, 36, { open: westOpen(200), roof: 33 }); volume(circle(-50, 9, 10.5), 19, 36, { open: westOpen(120), roof: 33 }); });

// east wing: rectangular block with two cylinders
const eastShape = rect(52, 0, 0, 8, 14);
const eastOpen = (s, y) => (s.face === 'out' ? slot(Math.abs(s.u), y, 7, 0.8, 4, 33) : (s.face === 'right' || s.face === 'left') && (tri(s.u, y, 0, 20, 8, 12) || slot(s.u, y, 0, 3.5, 4, 14)));
stage('পূর্ব ব্লক', () => { volume(eastShape, 2, 36, { open: eastOpen, roof: 34 }); volume(circle(44, -9, 7.5), 2, 37, { roof: 35 }); volume(circle(43, 8, 6), 2, 36, { roof: 34, open: (s, y) => disc(angDiff(s.u, 45) * Math.PI / 180 * s.r, y, 0, 18, 4) }); box(36, 2, -7, 45, 32, 7, concrete); });

// north entrance hall: the famous half-discs and triangle facade
const northShape = rect(0.5, -52, 270, 11.5, 13);
const northOpen = (s, y) => {
  if (s.face === 'out') return (disc(s.u, y, 0, 24, 9) && (y >= 25 || y <= 20)) && !(y === 23 || y === 22) || tri(s.u, y, 0, 3, 16, 9);
  return (s.face === 'left' || s.face === 'right') && (slot(s.u, y, 0, 1, 4, 28));
};
stage('উত্তরের প্রবেশ ভবন', () => { volume(northShape, 2, 32, { open: northOpen, roof: 30 }); box(-8, 2, -42, 9, 27, -34, concrete); });
stage('উত্তরের ছাদের দুই কক্ষ', () => { volume(rect(-8, -60, 270, 4, 5), 33, 36, { thick: 1.1 }); volume(rect(9, -60, 270, 4, 5), 33, 36, { thick: 1.1 }); });

// south: half-round hall, then the prayer hall with its four cylinders
stage('দক্ষিণের অর্ধবৃত্ত হল', () => {
  volume(circle(0.5, 37, 13.5), 2, 30, { roof: 28, open: (s, y) => s.u > 20 && s.u < 160 && (y === 29 || y === 28) && Math.floor(s.u / 8) % 2 === 0 });
  box(-6, 2, 49, 7, 28, 55, concrete);
});
const MOSQUE = [[-11, 55], [12, 55], [-12, 74], [11, 74]];
const mosqueCyl = (y0, y1) => {
  for (const [cx, cz] of MOSQUE) {
    volume(circle(cx, cz, 8.3), y0, y1, { thick: 1.8 });
    for (let x = cx - 8; x <= cx + 8; x++) for (let z = cz - 8; z <= cz + 8; z++) { // vertical marble lines
      const d = Math.hypot(x - cx, z - cz); if (d > 8.65 || d < 7.4) continue;
      const a = Math.round(Math.atan2(z - cz, x - cx) * 180 / Math.PI);
      if (((a + 360) % 45) < 6) for (let y = y0; y <= y1; y++) put(x, y, z, BAND);
    }
  }
};
stage('মসজিদের চার সিলিন্ডার (নিচ)', () => mosqueCyl(2, 13));
stage('মসজিদের চার সিলিন্ডার (মাঝ)', () => mosqueCyl(14, 24));
stage('মসজিদের চার সিলিন্ডার (উপর)', () => {
  mosqueCyl(25, 34);
  for (const [cx, cz] of MOSQUE) { // open tops with cross beams
    for (let x = cx - 7; x <= cx + 7; x++) for (let z = cz - 7; z <= cz + 7; z++) if (Math.hypot(x - cx, z - cz) < 6.6) put(x, 29, z, 'gray_terracotta');
    box(cx - 7, 34, cz, cx + 7, 34, cz, concrete); box(cx, 34, cz - 7, cx, 34, cz + 7, concrete);
  }
});
stage('নামাজ ঘর আর প্রধান ফটক', () => {
  volume(rect(0.5, 65, 90, 10, 11), 2, 32, { roof: 31, open: (s, y) => s.face === 'out' && (slot(s.u, y, 0, 3.5, 3, 7) || slot(s.u, y, 0, 3.5, 9, 11)) });
  box(-8, 32, 57, 9, 32, 73, brick);
});

// central drum above the roof: eight facets with giant circles
const drum = octagon(25);
const drumOpen = (s, y) => disc(s.u, y, 0, 37, 6.8) && Math.abs(s.u) > 0.6;
stage('কেন্দ্রীয় ড্রাম: আটটি বিশাল বৃত্ত', () => volume(drum, 28, 44, { open: drumOpen }));
stage('ড্রামের কোণার দেয়াল', () => {
  for (let i = 0; i < 8; i++) {
    const a = (i * 45 + 22.5) * Math.PI / 180;
    for (let r = 25; r <= 30; r++) { const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r); for (let y = 28; y <= 42 - (r > 28 ? 2 : 0); y++) { put(x, y, z, concrete(x, y, z)); put(x + (Math.abs(Math.cos(a)) < Math.abs(Math.sin(a)) ? 1 : 0), y, z + (Math.abs(Math.cos(a)) < Math.abs(Math.sin(a)) ? 0 : 1), concrete(x, y, z)); } }
  }
  const o = drum; for (let x = -26; x <= 26; x++) for (let z = -26; z <= 26; z++) { const s = o(x, z); if (s && !octagon(17)(x, z)) put(x, 43, z, roofing(x, 43, z)); }
});
stage('উপরের অষ্টভুজ আর কাচ', () => volume(octagon(18), 43, 50, { thick: 1.8, open: (s, y) => y >= 45 && y <= 48 && Math.abs(s.u) < 6 }));
stage('অধিবেশন কক্ষের ছাতা-ছাদ', () => {
  for (let x = -16; x <= 16; x++) for (let z = -16; z <= 16; z++) {
    const d = Math.hypot(x, z); if (d > 17.2) continue;
    const a = Math.atan2(z, x);
    const y = d > 15.5 ? 44 : Math.round(42 + 5 * Math.abs(Math.sin(a * 4)) * Math.sin(Math.min(1, d / 16) * Math.PI) + 3 * (1 - d / 16));
    put(x, y, z, hash(x, y, z) < 75 ? 'white_concrete' : 'light_gray_concrete'); for (let k = 1; k <= 3; k++) put(x, y - k, z, 'white_concrete');
  }
});
stage('ছাদের পতাকা-দণ্ড', () => { for (let y = 28; y <= 74; y++) put(-8, y, 22, y % 6 < 3 ? 'red_concrete' : 'white_concrete'); for (let y = 28; y <= 62; y++) put(-44, y, 9, 'iron_bars'); });

// north presidential square and lawns
stage('উত্তরের চত্বর, রাস্তা আর বাগান', () => {
  box(-30, 1, -88, 30, 1, -43, (x, y, z) => (x % 8 === 0 || z % 8 === 0 ? 'smooth_stone' : 'polished_diorite'));
  box(-W, 1, -108, W, 1, -105, 'gray_concrete');
  for (const x of [-34, 34]) box(x - 1, 1, -104, x + 1, 1, -43, 'gravel');
});

// south plaza
stage('দক্ষিণ প্লাজা (লাল ইট)', () => {
  box(-90, 1, 100, 90, 2, 150, brick);
  for (let x = -90; x <= 90; x++) { put(x, 2, 110, 'calcite'); put(x, 2, 138, 'calcite'); }
  for (const x of [-56, -28, 0, 28, 56]) box(x, 2, 110, x, 2, 138, 'calcite');
});
stage('প্লাজার ঢালু খাল আর সিঁড়ি', () => {
  for (const x0 of [-74, 68]) {
    for (let x = x0; x <= x0 + 6; x++) for (let z = 112; z <= 150; z++) { cur.delete(key(x, 2, z)); put(x, 2, z, 'air'); put(x, 1, z, 'gray_terracotta'); }
    box(x0 - 1, 3, 111, x0 - 1, 3, 150, 'brick_block'); box(x0 + 7, 3, 111, x0 + 7, 3, 150, 'brick_block'); box(x0, 3, 111, x0 + 6, 3, 111, 'brick_block');
  }
  box(-64, 1, 151, 64, 1, 154, brick); box(-64, 1, 155, 64, 1, 158, 'smooth_stone');
});
stage('সেতু আর র‍্যাম্প', () => {
  box(-3, 2, 83, 4, 2, 99, brick); box(-4, 2, 83, -4, 3, 99, 'brick_block'); box(5, 2, 83, 5, 3, 99, 'brick_block');
  box(-24, 2, 58, -17, 2, 99, brick); box(-25, 2, 58, -25, 2, 99, 'brick_block'); box(-25, 3, 58, -25, 3, 99, 'brick_wall'); box(-24, 2, 52, -14, 2, 58, brick);
  box(-1, 1, 76, 2, 1, 82, brick); box(-3, 2, 76, 4, 2, 82, brick);
  for (const z of [64, 70, 80]) box(-23, 3, z, -21, 3, z + 2, z === 70 ? 'black_concrete' : 'white_concrete');
});
stage('প্লাজার বাতি আর বাংলাদেশের পতাকা', () => {
  for (const x of [-60, -45, -30, -15, 15, 30, 45, 60]) for (const z of [117, 131]) {
    put(x, 3, z, 'smooth_stone'); for (let y = 4; y <= 6; y++) put(x, y, z, 'iron_bars');
    put(x, 7, z, 'sea_lantern');
  }
  for (let y = 3; y <= 15; y++) put(0, y, 126, 'iron_bars');
  for (let dx = 1; dx <= 8; dx++) for (let dy = 0; dy < 5; dy++) put(dx, 11 + dy, 126, Math.hypot(dx - 4.2, dy - 2) <= 1.7 ? 'red_wool' : 'green_wool');
});

// red brick buildings beside the lake
stage('দুই পাশের লাল ইটের ভবন', () => {
  for (const sx of [-1, 1]) {
    const x1 = sx < 0 ? -95 : 76, x2 = sx < 0 ? -76 : 95;
    for (let x = x1; x <= x2; x++) for (let z = 38; z <= 78; z++) {
      const edge = x === x1 || x === x2 || z === 38 || z === 78 || (z - 38) % 13 === 0;
      for (let y = 2; y <= 11; y++) if (edge && !(Math.hypot(((x - x1) % 10) - 5, y - 7) <= 2.6 && (z === 38 || z === 78))) put(x, y, z, brick(x, y, z));
      if (!edge) put(x, 11, z, (x + z) % 9 === 0 ? 'smooth_stone' : 'brown_terracotta');
    }
  }
});

// trees
const tree = (x, z, kind) => {
  const h = hash(x, 7, z);
  if (kind === 'cypress') { for (let y = 2; y <= 3; y++) put(x, y, z, 'spruce_log'); const top = 9 + (h % 4); for (let y = 4; y <= top; y++) { put(x, y, z, 'spruce_leaves'); if (y < top - 2) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(x + dx, y, z + dz, 'spruce_leaves'); } return; }
  const t = 4 + (h % 3); for (let y = 2; y <= t + 1; y++) put(x, y, z, 'oak_log');
  const r = 2 + (h % 2); for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (let dy = -1; dy <= 2; dy++) if (dx * dx + dz * dz + dy * dy * 2 <= r * r + 1 && !(dx === 0 && dz === 0 && dy < 1) && hash(x + dx, dy, z + dz) > 8) put(x + dx, t + 1 + dy, z + dz, (hash(x, 3, z) < 35 ? 'dark_oak_leaves' : 'oak_leaves'));
};
stage('সারি সারি ঝাউ গাছ', () => { for (let z = -100; z <= -46; z += 5) for (const x of [-39, -32, 32, 39]) tree(x, z, 'cypress'); });
stage('গাছপালা', () => {
  for (let x = -92; x <= 92; x += 6) for (const z of [-124, -117, -112]) tree(x + (hash(x, 1, z) % 3) - 1, z, 'oak');
  for (let x = -88; x <= 88; x += 7) if (Math.abs(x) > 42) tree(x, -48 - (hash(x, 2, 0) % 3), 'oak');
  for (const x of [-93, 93]) for (let z = -100; z <= 32; z += 7) tree(x + (hash(x, 4, z) % 3) - 1, z, 'oak');
  for (let x = -92; x <= -80; x += 6) for (let z = 84; z <= 96; z += 6) { tree(x, z, 'oak'); tree(-x, z, 'oak'); }
  for (const x of [-93, 93]) for (let z = 103; z <= 150; z += 8) tree(x, z, 'oak');
  for (let x = -20; x <= 20; x += 10) tree(x, -96, 'oak');
});

// ---------------------------------------------------------------- voxels -> compact mcb (merge runs)
function toScript(vox) {
  const layers = new Map();
  for (const [k, b] of vox) { const [x, y, z] = k.split(',').map(Number); const id = `${y}|${b}`; if (!layers.has(id)) layers.set(id, []); layers.get(id).push([x, z]); }
  const lines = [];
  for (const [id, cells] of [...layers].sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) {
    const [y, b] = id.split('|');
    cells.sort((p, q) => p[1] - q[1] || p[0] - q[0]);
    const open = new Map(), rects = [];
    for (let i = 0; i < cells.length;) {
      const [x, z] = cells[i]; let j = i; while (j + 1 < cells.length && cells[j + 1][1] === z && cells[j + 1][0] === cells[j][0] + 1) j++;
      const k = `${x},${cells[j][0]}`; const r = open.get(k);
      if (r && r[3] === z - 1) r[3] = z; else { const n = [x, cells[j][0], z, z]; open.set(k, n); rects.push(n); }
      i = j + 1;
    }
    for (const [x1, x2, z1, z2] of rects) lines.push(x1 === x2 && z1 === z2 ? `set ${b} ${x1},${y},${z1}` : `fill ${x1} ${y} ${z1} ${x2} ${y} ${z2} ${b}`);
  }
  return lines.join('\n');
}

const client = new Client({ name: 'sangsad', version: '1' });
await client.connect(new StdioClientTransport({ command: 'node', args: ['mcp/server.js'], stderr: 'ignore', env: { ...process.env } }));
const call = async (name, args) => (await client.callTool({ name, arguments: args })).content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
let i = 0;
for (const [title, vox] of stages) {
  const script = `${i === 0 ? 'new sangsad_bhaban' : 'use sangsad_bhaban'}\n${toScript(vox)}`;
  const res = await call('build', { script });
  i++;
  console.log(`${String(i).padStart(2)}/${stages.length} ${title}: ${res.split('\n')[0].slice(0, 110)}`);
  if (/^done with errors/.test(res)) { console.log(res.split('\n').slice(0, 6).join('\n')); break; }
  await new Promise((r) => setTimeout(r, PAUSE));
}
await client.close();
