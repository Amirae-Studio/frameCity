// Frame texts: any number of lines of raised lettering on a picture frame's
// face, each with its own words, font, size and colour, placed by the user.
//
// Shared by both frame builders (lib/frame.ts for the Studio's handmade
// models, lib/explore/frame.ts for Explore World). A text is stored by where
// the user put it — (u, v), a point as a fraction of the frame's half size —
// and is snapped at build time to the middle of the rail nearest that point,
// turned to run along it. So it stays on the frame as the size, border or
// shape changes, and works on rectangular and shaped (round, heart…) frames.
//
// Letters are drawn on a canvas and traced into vector outlines (marching
// squares at 50 % coverage), so they become clean solids that print in their
// own colour.

import * as THREE from "three";

export type FrameText = {
  id: string;
  text: string;
  /** Letter height, mm; 0 picks one to suit the rail. */
  size: number;
  color: string;
  /** A font key of the frame builder that draws it (see each lib's LabelFont). */
  font: string;
  /** Where the user put it, as a fraction of the frame's half width / half depth (x right, y up = top rail). */
  u: number;
  v: number;
};

/** Where new texts go, one after another: bottom rail, top rail, then the sides. */
const SPOTS: [number, number][] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

let seq = 0;
export function newFrameText(existing: FrameText[], init: Partial<FrameText> = {}): FrameText {
  const [u, v] = SPOTS[existing.length % SPOTS.length];
  return {
    id: `t${Date.now().toString(36)}${(seq++).toString(36)}`,
    text: "Your text",
    size: 0,
    color: "#FFFFFF",
    font: "sans",
    u,
    v,
    ...init,
  };
}

/** Named spots a text can jump to from the panel. */
export const RAIL_SPOTS = { top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0] } as const;
export type RailName = keyof typeof RAIL_SPOTS;

/** Letters' box: centre, size, and turn (radians) — they follow the rail they sit on. */
export type Plate = { id: string; color: string; cx: number; cy: number; w: number; h: number; rot: number; shapes: THREE.Shape[] };

/** A point in the plate's own frame (x along the letters, y up them). */
export const plateLocal = (p: Plate, x: number, y: number) => {
  const dx = x - p.cx, dy = y - p.cy, c = Math.cos(p.rot), s = Math.sin(p.rot);
  return [dx * c + dy * s, -dx * s + dy * c] as const;
};
/** The plate's own frame back to frame millimetres. */
export const plateWorld = (p: Plate, lx: number, ly: number) => {
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  return [p.cx + lx * c - ly * s, p.cy + lx * s + ly * c] as const;
};

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** 0 under any text, 1 well clear of all of them: keeps a smooth band under letters on a textured face. */
export function plateFade(plates: Plate[], x: number, y: number) {
  let f = 1;
  for (const p of plates) {
    const [lx, ly] = plateLocal(p, x, y);
    f *= smooth(0, 1.5, Math.max(Math.abs(lx) - p.w / 2, Math.abs(ly) - p.h / 2));
    if (f === 0) break;
  }
  return f;
}

function pointIn(x: number, y: number, l: THREE.Vector2[]) {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    if (l[i].y > y !== l[j].y > y && x < ((l[j].x - l[i].x) * (y - l[i].y)) / (l[j].y - l[i].y) + l[i].x) c = !c;
  }
  return c;
}

/**
 * Places every text on the frame.
 * @param outer The outline at the letter band's outer edge.
 * @param inner The outline at its inner edge — same number of points, point k across from point k.
 * @param half  The frame's half width / depth, mm (u, v are fractions of it).
 * @param fontCss CSS font for a text's font key at a pixel size.
 */
export function layoutTexts(
  texts: FrameText[],
  outer: THREE.Vector2[],
  inner: THREE.Vector2[],
  half: [number, number],
  cap: (t: FrameText) => number,
  fontCss: (font: string, px: number) => string
): Plate[] {
  const out: Plate[] = [];
  const n = Math.min(outer.length, inner.length);
  if (n < 3 || typeof document === "undefined") return out;
  const mid = Array.from({ length: n }, (_, k) => new THREE.Vector2((outer[k].x + inner[k].x) / 2, (outer[k].y + inner[k].y) / 2));
  // Per-mm length of the midline: the longest text can't wrap further than the whole way round.
  let perim = 0;
  for (let k = 0; k < n; k++) perim += mid[k].distanceTo(mid[(k + 1) % n]);

  for (const t of texts) {
    const words = t.text.trim();
    if (!words) continue;
    const px = t.u * half[0], py = t.v * half[1];
    let k0 = 0, best = Infinity;
    for (let k = 0; k < n; k++) {
      const d = mid[k].distanceToSquared(new THREE.Vector2(px, py));
      if (d < best) (best = d), (k0 = k);
    }
    // Run along the rail (its tangent), turned to read upright-ish.
    const a = outer[(k0 + 2) % n], b = outer[(k0 - 2 + n) % n];
    let rot = Math.atan2(a.y - b.y, a.x - b.x);
    if (rot > Math.PI / 2 + 1e-3) rot -= Math.PI;
    if (rot < -Math.PI / 2 - 1e-3) rot += Math.PI;
    const band = outer[k0].distanceTo(inner[k0]);
    const capMm = Math.max(1.5, Math.min(cap(t), band * 0.75));
    const h = Math.min(band, (capMm / 0.72) * 1.35 + 0.6);

    // Widest run of the band, centred here, the letters can fill.
    const cx = mid[k0].x, cy = mid[k0].y, c = Math.cos(rot), s = Math.sin(rot);
    const fits = (w: number) => {
      for (let i = 0; i <= 16; i++) {
        const lx = -w / 2 + (w * i) / 16;
        for (const ly of [-h / 2 + 0.2, 0, h / 2 - 0.2]) {
          const x = cx + lx * c - ly * s, y = cy + lx * s + ly * c;
          if (!pointIn(x, y, outer) || pointIn(x, y, inner)) return false;
        }
      }
      return true;
    };
    let lo = 0, hi = perim / 2;
    for (let it = 0; it < 18; it++) {
      const m = (lo + hi) / 2;
      if (fits(m)) lo = m;
      else hi = m;
    }
    if (lo < 4) continue; // no room here (a star's point, a tight corner)
    const ink = traceText(words, capMm, lo, (pxSize) => fontCss(t.font, pxSize));
    if (!ink) continue;
    const toFrame = (p: THREE.Vector2) => new THREE.Vector2(cx + p.x * c - p.y * s, cy + p.x * s + p.y * c);
    const shapes = loopsToShapes(ink.loops.map((l) => l.map(toFrame)));
    if (shapes.length) out.push({ id: t.id, color: t.color, cx, cy, w: ink.w, h: ink.h, rot, shapes });
  }
  return out;
}

/**
 * The letters as raised solids: each from just inside the face to `raise`
 * above its highest point under them. In Bambu Studio the frame part comes
 * first, so it claims the buried bit and the letters print exactly on the face.
 * @param faceZAt Height of the frame's face at a point, mm.
 */
export function extrudePlates(plates: Plate[], faceZAt: (x: number, y: number) => number, raise: number) {
  return plates.map((p) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i <= 16; i++) {
      for (let j = 0; j <= 6; j++) {
        const [x, y] = plateWorld(p, -p.w / 2 + (p.w * i) / 16, -p.h / 2 + (p.h * j) / 6);
        const z = faceZAt(x, y);
        if (!Number.isFinite(z)) continue;
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
    }
    if (!Number.isFinite(lo)) lo = hi = 0;
    const base = lo - 0.6;
    const g = new THREE.ExtrudeGeometry(p.shapes, { depth: hi + raise - base, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, base);
    g.deleteAttribute("uv");
    g.computeVertexNormals();
    return { id: p.id, color: p.color, geometry: g as THREE.BufferGeometry };
  });
}

/* ── Tracing ──────────────────────────────────────────────────────────── */

/** The words' ink as closed outlines, mm, centred on (0, 0), no wider than `maxW`. */
function traceText(text: string, cap: number, maxW: number, font: (px: number) => string) {
  const PX = 14; // canvas pixels per mm
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  // Cap height is roughly 0.72 of the font size for these faces.
  let fontPx = (cap / 0.72) * PX;
  ctx.font = font(fontPx);
  let tw = ctx.measureText(text).width;
  const room = Math.max(1, maxW - 1) * PX;
  if (tw > room) {
    fontPx *= room / tw;
    ctx.font = font(fontPx);
    tw = ctx.measureText(text).width;
  }
  const pad = 4;
  const W = Math.ceil(tw) + pad * 2;
  const H = Math.ceil(fontPx * 1.35) + pad * 2;
  canvas.width = W;
  canvas.height = H;
  ctx.font = font(fontPx);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, W / 2, H / 2 + fontPx * 0.04);
  const data = ctx.getImageData(0, 0, W, H).data;
  const val = (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= H ? 0 : data[(j * W + i) * 4 + 3] / 255);
  const wMm = W / PX, hMm = H / PX;
  // Pixel centre (i + 0.5, j + 0.5) → mm; canvas y runs down, frame y up.
  const toMm = (x: number, y: number) => new THREE.Vector2((x + 0.5) / PX - wMm / 2, hMm / 2 - (y + 0.5) / PX);
  // Specks and hairline slivers are far below a nozzle line, and the
  // extruder can't cap them cleanly either.
  const printable = (l: THREE.Vector2[]) => {
    const area = Math.abs(THREE.ShapeUtils.area(l));
    let perim = 0;
    for (let i = 0; i < l.length; i++) perim += l[i].distanceTo(l[(i + 1) % l.length]);
    return l.length >= 4 && area > 0.08 && (2 * area) / perim > 0.1;
  };
  const loops = traceContours(val, W, H)
    .map((l) => simplifyLoop(l.map(([x, y]) => toMm(x, y)), 0.01))
    .filter(printable);
  return loops.length ? { w: wMm, h: hMm, loops } : null;
}

/** Closed iso-0.5 contours of a sampled field, in pixel coordinates. */
export function traceContours(v: (i: number, j: number) => number, W: number, H: number): [number, number][][] {
  const iso = 0.5;
  const segs = new Map<string, { to: string; p: [number, number] }>();
  const lerp = (a: number, b: number) => (iso - a) / (b - a || 1e-9);

  for (let j = -1; j < H; j++) {
    for (let i = -1; i < W; i++) {
      const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
      const code = (a >= iso ? 8 : 0) | (b >= iso ? 4 : 0) | (c >= iso ? 2 : 0) | (d >= iso ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const E: Record<string, [string, [number, number]]> = {
        T: [`h${i},${j}`, [i + lerp(a, b), j]],
        R: [`v${i + 1},${j}`, [i + 1, j + lerp(b, c)]],
        B: [`h${i},${j + 1}`, [i + lerp(d, c), j + 1]],
        L: [`v${i},${j}`, [i, j + lerp(a, d)]],
      };
      const centre = (a + b + c + d) / 4 >= iso;
      const pairs: Record<number, string[][]> = {
        1: [["L", "B"]], 2: [["B", "R"]], 3: [["L", "R"]], 4: [["T", "R"]],
        5: centre ? [["T", "L"], ["R", "B"]] : [["T", "R"], ["L", "B"]],
        6: [["T", "B"]], 7: [["T", "L"]], 8: [["T", "L"]], 9: [["T", "B"]],
        10: centre ? [["T", "R"], ["L", "B"]] : [["T", "L"], ["R", "B"]],
        11: [["T", "R"]], 12: [["L", "R"]], 13: [["R", "B"]], 14: [["L", "B"]],
      };
      const corners: [number, number, boolean][] = [
        [i, j, a >= iso],
        [i + 1, j, b >= iso],
        [i + 1, j + 1, c >= iso],
        [i, j + 1, d >= iso],
      ];
      for (const [e1, e2] of pairs[code]) {
        let [k1, p1] = E[e1], [k2, p2] = E[e2];
        // Orient every segment with the ink on its left, so they chain into loops.
        const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
        const side = corners.map(([cx, cy, inside]) => ({ left: dx * (cy - p1[1]) - dy * (cx - p1[0]) > 0, inside }));
        const lefts = side.filter((q) => q.left), rights = side.filter((q) => !q.left);
        const inkLeft = lefts.length === 1 ? lefts[0].inside : rights.length === 1 ? !rights[0].inside : lefts[0].inside;
        if (!inkLeft) {
          [k1, k2] = [k2, k1];
          [p1, p2] = [p2, p1];
        }
        segs.set(k1, { to: k2, p: p1 });
      }
    }
  }
  const loops: [number, number][][] = [];
  const seen = new Set<string>();
  for (const start of segs.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let k = start;
    while (!seen.has(k) && segs.has(k)) {
      seen.add(k);
      const s = segs.get(k)!;
      loop.push(s.p);
      k = s.to;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Drops points that sit within `tol` of the line through their neighbours. */
export function simplifyLoop(pts: THREE.Vector2[], tol: number): THREE.Vector2[] {
  let out = pts;
  for (let pass = 0; pass < 3; pass++) {
    const next: THREE.Vector2[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = next.length ? next[next.length - 1] : out[out.length - 1];
      const b = out[i], c = out[(i + 1) % out.length];
      const abx = c.x - a.x, aby = c.y - a.y;
      const d = Math.abs((b.x - a.x) * aby - (b.y - a.y) * abx) / (Math.hypot(abx, aby) || 1);
      if (d > tol || out.length - (i - next.length) <= 4) next.push(b);
    }
    out = next;
  }
  return out;
}

/** Groups outlines into shapes with holes (the counters of a, o, e…) by nesting depth. */
export function loopsToShapes(loops: THREE.Vector2[][]): THREE.Shape[] {
  const area = (l: THREE.Vector2[]) => Math.abs(THREE.ShapeUtils.area(l));
  const info = loops.map((l, i) => ({
    parents: loops.map((_, k) => k).filter((k) => k !== i && pointIn(l[0].x, l[0].y, loops[k])),
  }));
  const shapes = new Map<number, THREE.Shape>();
  info.forEach((n, i) => {
    if (n.parents.length % 2 === 0) shapes.set(i, new THREE.Shape(loops[i]));
  });
  info.forEach((n, i) => {
    if (n.parents.length % 2 === 1) {
      // The hole belongs to the smallest outline around it.
      const owner = n.parents.filter((k) => shapes.has(k)).sort((a, b) => area(loops[a]) - area(loops[b]))[0];
      if (owner !== undefined) shapes.get(owner)!.holes.push(new THREE.Path(loops[i]));
    }
  });
  return [...shapes.values()];
}
