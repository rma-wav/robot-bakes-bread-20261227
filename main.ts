// A tiny earnest kitchen robot, dusted in flour, proudly presenting a
// hilariously lopsided sourdough loaf. Everything is drawn from code:
// a small supersampling rasterizer plus a hand-rolled PNG encoder
// (node:zlib only). Deterministic, offline, no text, no assets.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024;
const H = 1024;
const SS = 2; // supersample factor, box-downsampled at the end

type RGB = [number, number, number];

const INK: RGB = [74, 44, 32]; // warm dark-brown outline
const CREAM: RGB = [255, 246, 226];
const FLOUR: RGB = [255, 252, 244];
const TEAL: RGB = [64, 166, 160];
const TEAL_DARK: RGB = [38, 122, 120];
const TEAL_LIGHT: RGB = [140, 216, 205];
const CORAL: RGB = [240, 110, 88];
const PINK: RGB = [248, 166, 150];
const CRUST: RGB = [214, 138, 62];
const CRUST_DARK: RGB = [172, 96, 38];
const CRUST_LIGHT: RGB = [240, 183, 102];
const DOUGH: RGB = [250, 226, 178];
const BUTTER: RGB = [255, 224, 150];

class Canvas {
  buf: Uint8ClampedArray;
  w = W * SS;
  h = H * SS;
  constructor() {
    this.buf = new Uint8ClampedArray(this.w * this.h * 4);
  }
  px(x: number, y: number, c: RGB, a = 1) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    if (a >= 1) {
      this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
    } else {
      this.buf[i] += (c[0] - this.buf[i]) * a;
      this.buf[i + 1] += (c[1] - this.buf[i + 1]) * a;
      this.buf[i + 2] += (c[2] - this.buf[i + 2]) * a;
    }
    this.buf[i + 3] = 255;
  }
  // vertical gradient background
  gradient(top: RGB, mid: RGB, bot: RGB, split: number) {
    for (let y = 0; y < this.h; y++) {
      const t = y / this.h;
      const c: RGB = t < split
        ? [0, 1, 2].map((k) => top[k] + (mid[k] - top[k]) * (t / split)) as RGB
        : [0, 1, 2].map((k) => mid[k] + (bot[k] - mid[k]) * ((t - split) / (1 - split))) as RGB;
      for (let x = 0; x < this.w; x++) this.px(x, y, c);
    }
  }
  // filled ellipse, optionally rotated (radians)
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0, a = 1) {
    cx *= SS; cy *= SS; rx *= SS; ry *= SS;
    const R = Math.max(rx, ry) + 2;
    const cos = Math.cos(-rot), sin = Math.sin(-rot);
    for (let y = Math.floor(cy - R); y <= cy + R; y++) {
      for (let x = Math.floor(cx - R); x <= cx + R; x++) {
        const dx = x - cx, dy = y - cy;
        const u = dx * cos - dy * sin, v = dx * sin + dy * cos;
        if ((u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1) this.px(x, y, c, a);
      }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB, a = 1) {
    this.ellipse(cx, cy, r, r, c, 0, a);
  }
  // ellipse with a thick ink outline
  outlinedEllipse(cx: number, cy: number, rx: number, ry: number, fill: RGB, lw = 7, rot = 0) {
    this.ellipse(cx, cy, rx + lw, ry + lw, INK, rot);
    this.ellipse(cx, cy, rx, ry, fill, rot);
  }
  // rounded rectangle (axis aligned), optionally outlined
  rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1) {
    x *= SS; y *= SS; w *= SS; h *= SS; r *= SS;
    for (let py = Math.floor(y); py <= y + h; py++) {
      for (let px = Math.floor(x); px <= x + w; px++) {
        const qx = Math.max(x + r - px, px - (x + w - r), 0);
        const qy = Math.max(y + r - py, py - (y + h - r), 0);
        if (qx * qx + qy * qy <= r * r) this.px(px, py, c, a);
      }
    }
  }
  outlinedRRect(x: number, y: number, w: number, h: number, r: number, fill: RGB, lw = 7) {
    this.rrect(x - lw, y - lw, w + 2 * lw, h + 2 * lw, r + lw, INK);
    this.rrect(x, y, w, h, r, fill);
  }
  // filled polygon (even-odd scanline)
  poly(pts: [number, number][], c: RGB, a = 1) {
    const P = pts.map(([x, y]) => [x * SS, y * SS] as [number, number]);
    const ys = P.map((p) => p[1]);
    const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
    for (let y = y0; y <= y1; y++) {
      const xs: number[] = [];
      for (let i = 0; i < P.length; i++) {
        const [x1, yy1] = P[i];
        const [x2, yy2] = P[(i + 1) % P.length];
        if ((yy1 <= y && yy2 > y) || (yy2 <= y && yy1 > y)) {
          xs.push(x1 + ((y - yy1) / (yy2 - yy1)) * (x2 - x1));
        }
      }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        for (let x = Math.ceil(xs[i]); x <= xs[i + 1]; x++) this.px(x, y, c, a);
      }
    }
  }
  // thick round-capped line
  line(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, a = 1) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(2, Math.ceil(d * SS));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, w / 2, c, a);
    }
  }
  // outlined thick line: ink underlay, colour on top
  outlinedLine(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, lw = 6) {
    this.line(x1, y1, x2, y2, w + 2 * lw, INK);
    this.line(x1, y1, x2, y2, w, c);
  }
  // stroked arc (angles in radians, 0 = +x, clockwise because y is down)
  arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, w: number, c: RGB, alpha = 1) {
    const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) * Math.max(rx, ry) * SS));
    let prev: [number, number] | null = null;
    for (let i = 0; i <= steps; i++) {
      const t = a0 + ((a1 - a0) * i) / steps;
      const p: [number, number] = [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
      if (prev) this.line(prev[0], prev[1], p[0], p[1], w, c, alpha);
      prev = p;
    }
  }
  // irregular blob: union of overlapping circles along a wobbly ring + core
  blob(cx: number, cy: number, r: number, c: RGB, seed: number, squash = 1, a = 1) {
    this.ellipse(cx, cy, r * 0.82, r * 0.82 * squash, c, 0, a);
    for (let i = 0; i < 9; i++) {
      const t = (i / 9) * Math.PI * 2;
      const wob = 0.72 + 0.28 * Math.abs(Math.sin(seed + i * 2.39));
      this.circle(cx + Math.cos(t) * r * wob, cy + Math.sin(t) * r * wob * squash, r * 0.42, c, a);
    }
  }
  downsample(): Uint8ClampedArray {
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        for (let k = 0; k < 4; k++) {
          let s = 0;
          for (let dy = 0; dy < SS; dy++)
            for (let dx = 0; dx < SS; dx++)
              s += this.buf[((y * SS + dy) * this.w + x * SS + dx) * 4 + k];
          out[o + k] = s / (SS * SS);
        }
      }
    }
    return out;
  }
}

// ---- PNG encoder (CRC32 + zlib deflate, filter 0 rows) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(rgba: Uint8ClampedArray): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0;
    raw.set(rgba.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- little drawing helpers ----
function heart(g: Canvas, cx: number, cy: number, s: number, c: RGB, a = 1) {
  g.circle(cx - s * 0.42, cy - s * 0.25, s * 0.48, c, a);
  g.circle(cx + s * 0.42, cy - s * 0.25, s * 0.48, c, a);
  g.poly([[cx - s * 0.85, cy - s * 0.05], [cx + s * 0.85, cy - s * 0.05], [cx, cy + s * 0.95]], c, a);
}
function steamCurl(g: Canvas, cx: number, cy: number, s: number) {
  // a lazy S of steam, drawn as short arc segments
  g.arc(cx, cy, s * 0.55, s * 0.8, Math.PI * 0.15, Math.PI * 1.05, 9, FLOUR, 0.55);
  g.arc(cx + s * 0.15, cy - s * 1.15, s * 0.45, s * 0.7, Math.PI * 1.0, Math.PI * 1.95, 8, FLOUR, 0.45);
}
function flourFootprint(g: Canvas, cx: number, cy: number, rot: number, s: number) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const put = (dx: number, dy: number, rx: number, ry: number) =>
    g.ellipse(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, rx, ry, FLOUR, rot, 0.9);
  put(0, 6 * s, 17 * s, 24 * s); // sole
  put(0, 34 * s, 13 * s, 12 * s); // heel
  for (let i = -1; i <= 1; i++) put(i * 15 * s, -24 * s, 6.5 * s, 8 * s); // toes
}
function flourHandprint(g: Canvas, cx: number, cy: number, rot: number, s: number, c: RGB = FLOUR, a = 0.95) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const pt = (dx: number, dy: number): [number, number] =>
    [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
  const [px, py] = pt(0, 14 * s);
  g.ellipse(px, py, 30 * s, 34 * s, c, rot, a); // palm
  const fingers: [number, number, number][] = [
    [-30, -34, 44], [-11, -46, 56], [9, -48, 58], [28, -38, 46],
  ];
  for (const [fx, fy, len] of fingers) {
    const [x1, y1] = pt(fx * s * 0.8, -8 * s);
    const [x2, y2] = pt(fx * s, fy * s - len * s * 0.35);
    g.line(x1, y1, x2, y2, 15 * s, c, a);
  }
  const [tx1, ty1] = pt(24 * s, 16 * s);
  const [tx2, ty2] = pt(48 * s, -2 * s);
  g.line(tx1, ty1, tx2, ty2, 15 * s, c, a); // thumb
}

// ---- the scene ----
function draw(): Canvas {
  const g = new Canvas();

  // warm kitchen wall + floor
  g.gradient([255, 214, 170], [255, 190, 150], [226, 138, 96], 0.78);
  // big round window of morning light behind the robot
  g.circle(500, 420, 356, INK);
  g.circle(500, 420, 342, [255, 236, 196]);
  g.circle(500, 420, 342 - 46, [255, 243, 214]);
  g.line(500, 84, 500, 756, 10, [244, 208, 158]);
  // hanging utensils, kept quiet at the edges
  g.line(96, 60, 96, 150, 8, INK);
  g.outlinedEllipse(96, 196, 30, 46, [196, 206, 210], 6);
  g.line(928, 60, 928, 140, 8, INK);
  g.outlinedRRect(896, 140, 64, 92, 26, [196, 206, 210], 6);
  for (let i = 0; i < 3; i++) g.line(912 + i * 16, 156, 912 + i * 16, 216, 7, INK);
  // bunting across the top corners
  const bunt: RGB[] = [CORAL, BUTTER, TEAL_LIGHT, PINK];
  for (let i = 0; i < 7; i++) {
    const x = 30 + i * 64, y = 26 + Math.sin(i * 0.9) * 14;
    g.poly([[x, y], [x + 52, y + 6], [x + 26, y + 58]], bunt[i % 4]);
    const x2 = 994 - i * 64;
    g.poly([[x2, y], [x2 - 52, y + 6], [x2 - 26, y + 58]], bunt[(i + 2) % 4]);
  }
  // floor
  g.poly([[0, 806], [1024, 806], [1024, 1024], [0, 1024]], [222, 144, 102]);
  g.line(0, 806, 1024, 806, 10, INK);
  for (let i = 0; i < 6; i++) g.line(60 + i * 180, 1024, 150 + i * 150, 806, 6, [196, 116, 78], 0.8);
  g.line(0, 884, 1024, 884, 6, [196, 116, 78], 0.7);
  g.line(0, 952, 1024, 952, 6, [196, 116, 78], 0.7);
  // soft shadow under the hero
  g.ellipse(512, 930, 360, 52, [176, 102, 66], 0, 0.55);
  // flour footprints wandering in from the bottom corner
  flourFootprint(g, 120, 968, -0.5, 1.15);
  flourFootprint(g, 216, 916, -0.35, 1.0);
  flourFootprint(g, 300, 962, -0.55, 1.05);
  flourFootprint(g, 838, 966, 0.45, 1.1);
  flourFootprint(g, 748, 918, 0.3, 0.95);
  // spilled flour puddles
  g.ellipse(168, 872, 58, 13, FLOUR, 0, 0.8);
  g.ellipse(884, 866, 64, 14, FLOUR, 0, 0.8);
  g.ellipse(512, 996, 74, 15, FLOUR, 0, 0.65);

  // ---------- robot: legs and floury feet ----------
  g.outlinedLine(345, 820, 335, 892, 44, TEAL_DARK);
  g.outlinedLine(478, 820, 492, 892, 44, TEAL_DARK);
  g.outlinedEllipse(322, 908, 62, 30, CORAL, 7);
  g.outlinedEllipse(508, 908, 62, 30, CORAL, 7);
  g.blob(300, 896, 26, FLOUR, 0.6, 0.5, 0.9);
  g.blob(532, 898, 24, FLOUR, 3.1, 0.5, 0.9);

  // ---------- robot: body, apron, neckerchief ----------
  g.outlinedRRect(242, 512, 336, 338, 92, TEAL, 8);
  g.rrect(242, 512, 336, 90, 92, TEAL_LIGHT, 0.55); // top sheen
  // apron
  g.outlinedRRect(288, 582, 244, 268, 56, [255, 238, 208], 6);
  g.line(318, 582, 352, 520, 16, CREAM);
  g.line(502, 582, 468, 520, 16, CREAM);
  g.rrect(452, 758, 62, 56, 14, [255, 238, 205]);
  g.arc(483, 786, 31, 28, 0, Math.PI, 6, INK);
  // the flour handprint on the belly, pressed there mid-bake
  // neckerchief knot
  g.poly([[352, 500], [468, 500], [410, 578]], CORAL);
  g.line(352, 500, 410, 578, 7, INK);
  g.line(468, 500, 410, 578, 7, INK);
  g.circle(410, 512, 30, INK);
  g.circle(410, 512, 24, [214, 76, 58]);

  // ---------- robot: head ----------
  // ear knobs
  g.outlinedEllipse(216, 360, 34, 52, CORAL, 7);
  g.outlinedEllipse(604, 360, 34, 52, CORAL, 7);
  g.circle(216, 360, 14, BUTTER);
  g.circle(604, 360, 14, BUTTER);
  // antenna, bent with effort, dough blob plopped on top
  g.outlinedLine(410, 196, 466, 104, 15, TEAL_DARK, 5);
  g.circle(472, 98, 20, CORAL); // the antenna ball, peeking out
  g.blob(486, 84, 50, INK, 1.2, 0.92);
  g.blob(486, 80, 45, DOUGH, 1.2, 0.92);
  g.line(520, 104, 526, 158, 19, DOUGH); // a slow drip
  g.circle(527, 166, 11, DOUGH);
  g.circle(462, 60, 10, FLOUR, 0.9);
  g.circle(502, 76, 7, CRUST_LIGHT, 0.9);
  // head shell + face screen
  g.outlinedEllipse(410, 352, 196, 172, TEAL, 8);
  g.ellipse(410, 352, 196, 172, TEAL_LIGHT, 0, 0.0);
  g.blob(296, 244, 48, FLOUR, 5.0, 0.5, 0.95); // flour dusted on top
  g.blob(518, 230, 34, FLOUR, 2.2, 0.48, 0.85);
  g.outlinedEllipse(410, 366, 152, 130, CREAM, 6);
  // raised, hopeful brows
  g.arc(338, 306, 42, 30, Math.PI * 1.12, Math.PI * 1.88, 11, INK);
  g.arc(478, 300, 42, 30, Math.PI * 1.12, Math.PI * 1.88, 11, INK);
  // big beaming eyes, glancing up at the loaf's giant bubble
  for (const ex of [338, 478]) {
    g.outlinedEllipse(ex, 356, 40, 50, [255, 255, 255], 6);
    g.circle(ex + 13, 338, 21, INK);
    g.circle(ex + 20, 330, 8, [255, 255, 255]);
    g.circle(ex + 5, 350, 4.5, [255, 255, 255]);
  }
  // rosy cheeks, one with a flour smudge
  g.ellipse(292, 424, 38, 24, PINK, 0, 0.85);
  g.ellipse(528, 424, 38, 24, PINK, 0, 0.85);
  g.blob(540, 404, 26, FLOUR, 0.9, 0.6, 0.9);
  // wide-open delighted smile
  g.ellipse(410, 440, 56, 44, INK);
  g.ellipse(410, 428, 56, 36, CREAM);
  g.ellipse(410, 458, 34, 20, [232, 110, 110]); // tongue
  g.arc(410, 428, 58, 42, Math.PI * 0.08, Math.PI * 0.92, 9, INK);
  // little chin light, glowing with pride
  g.outlinedEllipse(410, 512, 17, 12, BUTTER, 5);

  // ---------- the loaf: leaning like Pisa, one huge bubble ----------
  const loafRot = -0.30;
  // small shy bump on the low end
  g.outlinedEllipse(420, 762, 84, 68, CRUST, 8, loafRot);
  // main body
  g.ellipse(656, 696, 292 + 8, 188 + 8, INK, loafRot);
  g.ellipse(656, 696, 292, 188, CRUST, loafRot);
  g.ellipse(634, 658, 258, 152, CRUST_LIGHT, loafRot, 0.85);
  g.ellipse(668, 744, 252, 128, CRUST_DARK, loafRot, 0.45); // toasted underside
  // the one enormous bubble, straining at the high end
  g.circle(862, 524, 102, INK);
  g.circle(862, 524, 94, DOUGH);
  g.ellipse(826, 478, 42, 26, FLOUR, -0.6, 0.95); // shine
  g.circle(902, 568, 13, CRUST_LIGHT, 0.9);
  g.circle(880, 596, 8, CRUST_LIGHT, 0.9);
  g.arc(862, 524, 94, 94, Math.PI * 0.55, Math.PI * 1.15, 8, CRUST, 0.8);
  // scoring slashes opening pale along the top
  const slashes: [number, number, number][] = [
    [486, 690, 72], [600, 634, 86], [712, 582, 78],
  ];
  for (const [sx, sy, len] of slashes) {
    const dx = Math.cos(loafRot + 0.5) * len / 2;
    const dy = Math.sin(loafRot + 0.5) * len / 2;
    g.line(sx - dx, sy - dy, sx + dx, sy + dy, 26, INK);
    g.line(sx - dx, sy - dy, sx + dx, sy + dy, 16, DOUGH);
  }
  // flour dusting settled on the crust
  g.blob(548, 598, 46, FLOUR, 3.7, 0.38, 0.7);
  g.blob(738, 528, 40, FLOUR, 1.4, 0.38, 0.65);
  g.blob(452, 722, 36, FLOUR, 5.5, 0.42, 0.6);
  // a few honest cracks
  g.arc(588, 734, 60, 34, Math.PI * 0.15, Math.PI * 0.75, 6, CRUST_DARK, 0.8);
  g.arc(724, 682, 48, 28, Math.PI * 0.2, Math.PI * 0.8, 6, CRUST_DARK, 0.8);

  // ---------- arms and mitts gripping the loaf ----------
  // left arm reaching under the low end
  g.outlinedLine(262, 606, 396, 752, 52, TEAL, 7);
  g.circle(262, 606, 33, CREAM); // cuff
  g.arc(262, 606, 33, 33, 0, Math.PI * 2, 6, INK);
  // right arm stretched up to steady the leaning tower
  g.outlinedLine(556, 592, 700, 618, 52, TEAL, 7);
  g.outlinedLine(700, 618, 852, 688, 52, TEAL, 7);
  g.circle(556, 592, 33, CREAM);
  g.arc(556, 592, 33, 33, 0, Math.PI * 2, 6, INK);
  // oven mitts
  g.outlinedEllipse(416, 772, 58, 50, CORAL, 7, 0.5);
  g.outlinedEllipse(462, 734, 26, 34, CORAL, 6, 0.7); // thumb
  g.arc(416, 772, 40, 34, Math.PI * 0.1, Math.PI * 0.9, 6, [214, 76, 58]);
  g.blob(402, 754, 24, FLOUR, 4.4, 0.6, 0.9);
  g.outlinedEllipse(866, 694, 56, 50, CORAL, 7, -0.4);
  g.outlinedEllipse(820, 658, 25, 33, CORAL, 6, -0.7);
  g.arc(866, 694, 38, 33, Math.PI * 0.1, Math.PI * 0.9, 6, [214, 76, 58]);
  g.blob(882, 674, 22, FLOUR, 2.6, 0.6, 0.9);

  // flour handprint pressed into the apron belly mid-bake
  flourHandprint(g, 344, 654, -0.28, 0.74, [228, 196, 158], 0.9);
  flourHandprint(g, 340, 648, -0.28, 0.74);

  // ---------- steam, hearts, flour in the air ----------
  steamCurl(g, 648, 470, 54);
  steamCurl(g, 756, 430, 44);
  heart(g, 928, 356, 30, CORAL, 0.95);
  heart(g, 128, 330, 24, PINK, 0.95);
  heart(g, 884, 262, 20, PINK, 0.9);
  // deterministic flour motes drifting around the hero
  let seed = 20261227;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < 90; i++) {
    const x = 90 + rand() * 844;
    const y = 120 + rand() * 680;
    g.circle(x, y, 2.5 + rand() * 4.5, FLOUR, 0.35 + rand() * 0.5);
  }
  // sparkles of pride
  for (const [sx, sy, s] of [[168, 520, 20], [940, 470, 17], [760, 300, 15]] as const) {
    g.poly([[sx, sy - s], [sx + s * 0.28, sy - s * 0.28], [sx + s, sy], [sx + s * 0.28, sy + s * 0.28],
      [sx, sy + s], [sx - s * 0.28, sy + s * 0.28], [sx - s, sy], [sx - s * 0.28, sy - s * 0.28]], BUTTER);
  }
  return g;
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(process.cwd(), "output");
mkdirSync(outDir, { recursive: true });
const png = encodePng(draw().downsample());
if (png.length > 1024 * 1024) throw new Error(`entry.png too large: ${png.length} bytes`);
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote ${join(outDir, "entry.png")} (${png.length} bytes, ${W}x${H})`);
