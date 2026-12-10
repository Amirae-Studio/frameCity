// Printable picture frame for a city tile, sized to the tile's print size.
//
// Built like the hand-made sample frame: a border around a pocket the tile
// drops into, a ledge (or solid back) it rests on, and a keyhole hanger cut
// into the back of the top rail. The frame prints face-up with its back on
// the bed, so geometry is in millimetres, Z up, back at z = 0, centred on XY.
//
// The body is one swept surface: a cross-section profile (inset from the outer
// edge, height) is placed on rounded-rectangle rings that all share the same
// sample layout, so neighbouring rings stitch into clean quads. Textures and
// the nameplate displace the front face's vertices in Z.

import * as THREE from "three";
import { extrudePlates, layoutTexts, plateFade, type FrameText } from "./frameText";

export type FrameProfile = "flat" | "chamfer" | "rounded" | "stepped" | "cove";
export type LabelFont = "sans" | "serif" | "mono";
export type FrameTexture = "smooth" | "wood" | "reeded" | "crackle" | "hammered" | "knurl";

export type FrameOptions = {
  border: number; // rail width, mm
  depth: number; // total thickness, mm
  radius: number; // outer corner radius, mm (≤ border)
  profile: FrameProfile;
  texture: FrameTexture;
  textureDepth: number; // mm carved into the face
  textureScale: number; // 1 = default pattern size
  back: "open" | "solid";
  lip: number; // ledge the tile rests on, open back only, mm
  backThickness: number; // ledge / back panel thickness, mm
  clearance: number; // gap around the tile on each side, mm
  hanger: boolean;
  /** Lines of raised lettering, each placed on a rail by the user. */
  texts: FrameText[];
  labelColor: string; // the look's colour for letters (new texts start with it)
  labelFont: LabelFont; // the look's font for letters
  color: string;
};

export const FRAME_DEFAULTS: FrameOptions = {
  border: 15,
  depth: 20,
  radius: 0,
  profile: "flat",
  texture: "smooth",
  textureDepth: 0.6,
  textureScale: 1,
  back: "open",
  lip: 10,
  backThickness: 1.5,
  clearance: 0.3,
  hanger: true,
  texts: [],
  labelColor: "#FFFFFF",
  labelFont: "sans",
  color: "#000000",
};

export const PROFILE_LABELS: Record<FrameProfile, string> = {
  flat: "Flat",
  chamfer: "Chamfer",
  rounded: "Rounded",
  stepped: "Stepped",
  cove: "Cove",
};

export const TEXTURE_LABELS: Record<FrameTexture, string> = {
  smooth: "Smooth",
  wood: "Wood grain",
  reeded: "Lines",
  crackle: "Cracks",
  hammered: "Hammered",
  knurl: "Diamond",
};

export const FONT_LABELS: Record<LabelFont, string> = { sans: "Sans", serif: "Serif", mono: "Mono" };

const FONT_STACKS: Record<LabelFont, string> = {
  sans: '700 {px}px "Inter", "Helvetica Neue", Arial, sans-serif',
  serif: '700 {px}px Georgia, "Times New Roman", serif',
  mono: '700 {px}px "SF Mono", Menlo, Consolas, monospace',
};

/** Letters stand this far proud of the frame face, mm (four 0.2 mm layers). */
const LABEL_RAISE = 0.8;

/** Narrowest rail that still has room for the keyhole and its walls. */
export const MIN_HANGER_BORDER = 15;

export type FrameSize = { w: number; d: number; h: number; opening: { w: number; d: number } };

export function frameSize(tile: { w: number; d: number }, o: FrameOptions): FrameSize {
  const ow = tile.w + o.clearance * 2;
  const od = tile.d + o.clearance * 2;
  return { w: ow + o.border * 2, d: od + o.border * 2, h: o.depth, opening: { w: ow, d: od } };
}

/** Height above the frame's back where the tile's base sits. */
export const seatHeight = (o: FrameOptions) => o.backThickness;

/* ── Textures ─────────────────────────────────────────────────────────── */

function hash(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

function valueNoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    v += amp * valueNoise(x * f, y * f);
    f *= 2;
    amp *= 0.5;
  }
  return v;
}

/** Distances to the nearest and second-nearest feature point of a jittered grid. */
function worley(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = Infinity, f2 = Infinity;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j;
      const px = cx + hash(cx, cy), py = cy + hash(cy * 1.7, cx * 0.3);
      const dd = Math.hypot(px - x, py - y);
      if (dd < f1) {
        f2 = f1;
        f1 = dd;
      } else if (dd < f2) f2 = dd;
    }
  }
  return [f1, f2];
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Surface height in [0, 1] (1 = the untouched face) at a point on the frame.
 * `along` runs down the length of the rail the point is on and `across` over
 * its width, so grain and lines follow each rail and meet at mitred corners.
 */
export function textureHeight(t: FrameTexture, x: number, y: number, along: number, across: number, scale: number) {
  const s = Math.max(0.25, scale);
  switch (t) {
    case "smooth":
      return 1;
    case "wood": {
      // Growth rings: stripes along the rail, bent by low-frequency noise,
      // with fine fibre streaks running the same way.
      const warp = 2.2 * fbm(along * 0.025 / s, across * 0.18 / s, 3) + 0.6 * fbm(along * 0.12 / s, across * 0.6 / s, 2);
      const ring = 0.5 + 0.5 * Math.sin(((across / (1.9 * s)) + warp * 2.4) * Math.PI);
      const fibre = valueNoise(along * 0.35 / s, across * 3.2 / s);
      return Math.min(1, 0.25 + 0.75 * Math.pow(ring, 0.55) * (0.78 + 0.22 * fibre));
    }
    case "reeded": {
      // Rounded flutes running along each rail.
      const p = 1.8 * s;
      const f = (((across / p) % 1) + 1) % 1;
      return Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
    }
    case "crackle": {
      // Thin cracks along cell borders; a little noise breaks up the cells.
      const cell = 7 * s;
      const nx = x / cell + 0.35 * fbm(x * 0.08 / s, y * 0.08 / s, 2);
      const ny = y / cell + 0.35 * fbm(y * 0.08 / s + 9, x * 0.08 / s, 2);
      const [f1, f2] = worley(nx, ny);
      return smooth(0.02, 0.09, f2 - f1);
    }
    case "hammered": {
      const cell = 4.5 * s;
      const [f1] = worley(x / cell, y / cell);
      return Math.min(1, 0.15 + f1 * f1 * 1.6);
    }
    case "knurl": {
      // Diamond pyramids, like a knurled grip.
      const p = 2.4 * s;
      const tri = (v: number) => Math.abs(((((v / p) % 1) + 1) % 1) * 2 - 1);
      return 1 - Math.min(tri(x + y), tri(x - y));
    }
  }
}

/* ── Profile ──────────────────────────────────────────────────────────── */

/** One cross-section point: inset from the outer edge, height above the back. */
type PP = { u: number; z: number; face?: boolean };

/** Outer side and front face, from the back's outer edge to the pocket's rim. */
function frontProfile(o: FrameOptions): PP[] {
  const B = o.border, D = o.depth;
  const c = Math.min(B * 0.3, D * 0.3, 4);
  switch (o.profile) {
    case "flat":
      return [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: B, z: D, face: true }];
    case "chamfer":
      return [{ u: 0, z: 0 }, { u: 0, z: D - c }, { u: c, z: D, face: true }, { u: B, z: D, face: true }];
    case "rounded": {
      const R = Math.min(B * 0.45, D * 0.45, 6);
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D - R }];
      for (let k = 1; k <= 10; k++) {
        const a = (k / 10) * (Math.PI / 2);
        pts.push({ u: R - R * Math.cos(a), z: D - R + R * Math.sin(a), face: k === 10 });
      }
      pts.push({ u: B, z: D, face: true });
      return pts;
    }
    case "stepped": {
      const step = Math.min(2.5, D * 0.2);
      const m = B * 0.5;
      return [
        { u: 0, z: 0 },
        { u: 0, z: D, face: true },
        { u: m, z: D, face: true },
        { u: m, z: D - step },
        { u: m + 0.01, z: D - step, face: true },
        { u: B, z: D - step, face: true },
      ];
    }
    case "cove": {
      // Flat outer band, then a concave sweep down toward the opening.
      const h = Math.min(4, D * 0.3);
      const m = B * 0.35;
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: m, z: D, face: true }];
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        pts.push({ u: m + t * (B - m), z: D - h * Math.sqrt(1 - (1 - t) ** 2), face: true });
      }
      return pts;
    }
  }
}

/** Splits long face segments so the texture has vertices to move. */
function densify(pts: PP[], step: number): PP[] {
  const out: PP[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.face && b.face) {
      const len = Math.hypot(b.u - a.u, b.z - a.z);
      const n = Math.ceil(len / step);
      for (let k = 1; k < n; k++) out.push({ u: a.u + ((b.u - a.u) * k) / n, z: a.z + ((b.z - a.z) * k) / n, face: true });
    }
    out.push(b);
  }
  return out;
}

/* ── Rings ────────────────────────────────────────────────────────────── */

type Layout = { nx: number; ny: number; m: number };

/** Rounded rectangle sampled with a fixed layout: every ring has the same
 *  point count, so ring i and ring i+1 stitch index for index. */
function ring(hw: number, hd: number, rad: number, L: Layout): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const sx = hw - rad, sy = hd - rad;
  const arc = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= L.m; k++) {
      const a = a0 + (k / L.m) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + rad * Math.cos(a), cy + rad * Math.sin(a)));
    }
  };
  const side = (ax: number, ay: number, bx: number, by: number, n: number) => {
    for (let k = 1; k < n; k++) pts.push(new THREE.Vector2(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
  };
  arc(sx, sy, 0);
  side(sx, hd, -sx, hd, L.nx);
  arc(-sx, sy, Math.PI / 2);
  side(-hw, sy, -hw, -sy, L.ny);
  arc(-sx, -sy, Math.PI);
  side(-sx, -hd, sx, -hd, L.nx);
  arc(sx, -sy, (3 * Math.PI) / 2);
  side(hw, -sy, hw, sy, L.ny);
  return pts;
}

/* ── Nameplate ────────────────────────────────────────────────────────── */

/** Usable band of the bottom rail for letters: [inset from outer edge, width]. */
function labelBand(o: FrameOptions): [number, number] {
  const B = o.border, D = o.depth;
  switch (o.profile) {
    case "stepped":
      return [0, B * 0.5]; // the raised outer step
    case "chamfer": {
      const c = Math.min(B * 0.3, D * 0.3, 4);
      return [c, B - c];
    }
    case "rounded": {
      const R = Math.min(B * 0.45, D * 0.45, 6);
      return [R, B - R];
    }
    default:
      return [0, B];
  }
}

/** Largest letter height that fits the rail. */
export const maxLabelSize = (o: FrameOptions) => Math.max(2, labelBand(o)[1] * 0.75);
/** Letter height used when the user hasn't picked one. */
export const autoLabelSize = (o: FrameOptions) => Math.max(2, labelBand(o)[1] * 0.42);

export type FrameBuild = {
  geometry: THREE.BufferGeometry;
  /** Each text's letters as a separate solid, printed in its own colour. */
  texts: { id: string; color: string; geometry: THREE.BufferGeometry }[];
  /** Half width / depth of the frame, mm: texts are placed as fractions of it. */
  half: [number, number];
  size: FrameSize;
};

export async function buildFrame(tile: { w: number; d: number }, o: FrameOptions): Promise<FrameBuild> {
  const size = frameSize(tile, o);
  const hw = size.w / 2, hd = size.d / 2;
  const B = o.border;
  const r = Math.min(Math.max(0, o.radius), B);
  const detailed = o.texture !== "smooth";
  const step = detailed ? 0.4 : 2;

  // Cross-section, as one closed loop for an open back, or open with two caps
  // (pocket floor, back panel) for a solid back.
  const front = frontProfile(o);
  const rimZ = front[front.length - 1].z;
  const T = o.backThickness;
  let loop: PP[];
  const solid = o.back === "solid";
  if (solid) {
    loop = [{ u: B, z: T }, { u: B, z: rimZ }, ...front.slice().reverse()];
  } else {
    const lip = Math.min(o.lip, Math.min(size.opening.w, size.opening.d) / 2 - 5);
    loop = [...front, { u: B, z: T }, { u: B + lip, z: T }, { u: B + lip, z: 0 }];
  }
  // A repeated point would make a zero-width strip of slivers.
  loop = densify(loop, step).filter((p, i, a) => i === 0 || Math.hypot(p.u - a[i - 1].u, p.z - a[i - 1].z) > 1e-6);
  // Face arc length from each end, for fading the texture out at the edges.
  const faceIdx = loop.map((p, i) => (p.face ? i : -1)).filter((i) => i >= 0);
  const faceDist = new Map<number, number>();
  {
    let acc = 0;
    const along: number[] = [];
    for (let k = 0; k < faceIdx.length; k++) {
      if (k) acc += Math.hypot(loop[faceIdx[k]].u - loop[faceIdx[k - 1]].u, loop[faceIdx[k]].z - loop[faceIdx[k - 1]].z);
      along.push(acc);
    }
    faceIdx.forEach((i, k) => faceDist.set(i, Math.min(along[k], acc - along[k])));
  }

  const L: Layout = {
    nx: Math.max(1, Math.ceil((2 * (hw - r)) / step)),
    ny: Math.max(1, Math.ceil((2 * (hd - r)) / step)),
    m: Math.max(r > 0 ? 12 : 1, Math.ceil(((Math.PI / 2) * r) / step)),
  };

  // Letters sit on the flat band of the rail nearest where the user put them.
  const [bandU, bandW] = labelBand(o);
  const plates = layoutTexts(
    o.texts,
    ring(hw - bandU, hd - bandU, Math.max(0, r - bandU), L),
    ring(hw - bandU - bandW, hd - bandU - bandW, Math.max(0, r - bandU - bandW), L),
    [hw, hd],
    (t) => Math.min(t.size > 0 ? t.size : autoLabelSize(o), maxLabelSize(o)),
    (font, px) => (FONT_STACKS[font as LabelFont] ?? FONT_STACKS.sans).replace("{px}", px.toFixed(1))
  );
  const amp = o.texture === "smooth" ? 0 : Math.max(0, o.textureDepth);

  const pos: number[] = [];
  const rings: number[][] = [];
  const vert = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    return pos.length / 3 - 1;
  };

  loop.forEach((p, li) => {
    const pts = ring(hw - p.u, hd - p.u, Math.max(0, r - p.u), L);
    const fade = p.face ? smooth(0, 1.2, faceDist.get(li) ?? 0) : 0;
    const idx: number[] = [];
    let last: THREE.Vector2 | null = null;
    for (const q of pts) {
      // Square corners collapse a corner's samples onto one point: share it,
      // so no zero-area triangles reach the slicer.
      if (last && last.distanceToSquared(q) < 1e-12) {
        idx.push(idx[idx.length - 1]);
        continue;
      }
      last = q;
      let z = p.z;
      if (p.face && fade > 0) {
        const dx = hw - Math.abs(q.x), dy = hd - Math.abs(q.y);
        const onRail = dy < dx; // top/bottom rail vs left/right stile (mitred)
        const along = onRail ? q.x : q.y;
        const across = onRail ? dy : dx;
        let a = amp;
        // A smooth band under the letters keeps them readable on any texture.
        if (plates.length) a *= plateFade(plates, q.x, q.y);
        if (a > 0) z -= a * (1 - textureHeight(o.texture, q.x, q.y, along, across, o.textureScale)) * fade;

      }
      idx.push(vert(q.x, q.y, z));
    }
    // The first and last samples may also coincide.
    if (pts[0].distanceToSquared(pts[pts.length - 1]) < 1e-12) idx[idx.length - 1] = idx[0];
    rings.push(idx);
  });

  const index: number[] = [];
  const tri = (a: number, b: number, c: number) => {
    if (a !== b && b !== c && a !== c) index.push(a, b, c);
  };
  const N = rings[0].length;
  // Rings run counter-clockwise; walking the open-back profile outward-first
  // gives outward normals, the solid-back profile runs the other way.
  const strip = (A: number[], Bn: number[]) => {
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      if (solid) {
        tri(A[j], Bn[j1], A[j1]);
        tri(A[j], Bn[j], Bn[j1]);
      } else {
        tri(A[j], A[j1], Bn[j1]);
        tri(A[j], Bn[j1], Bn[j]);
      }
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) strip(rings[i], rings[i + 1]);

  /** Flat face at a ring-loop's height: outer loop minus holes, facing up or down. */
  const cap = (outer: number[], holes: number[][], up: boolean) => {
    const clean = (l: number[]) => l.filter((v, i) => v !== l[(i + l.length - 1) % l.length]);
    const loops = [clean(outer), ...holes.map(clean)];
    const v2 = (i: number) => new THREE.Vector2(pos[i * 3], pos[i * 3 + 1]);
    const flat = loops.flat();
    const faces = THREE.ShapeUtils.triangulateShape(loops[0].map(v2), loops.slice(1).map((l) => l.map(v2)));
    for (const [a, b, c] of faces) {
      const A = flat[a], Bv = flat[b], C = flat[c];
      const cross =
        (pos[Bv * 3] - pos[A * 3]) * (pos[C * 3 + 1] - pos[A * 3 + 1]) -
        (pos[Bv * 3 + 1] - pos[A * 3 + 1]) * (pos[C * 3] - pos[A * 3]);
      if (cross > 0 === up) tri(A, Bv, C);
      else tri(A, C, Bv);
    }
  };

  const backRing = solid ? rings[rings.length - 1] : rings[0];
  const backHoles: number[][] = solid ? [] : [rings[rings.length - 1]];
  const hanger = o.hanger && B >= MIN_HANGER_BORDER && o.depth >= 10;
  if (hanger) backHoles.push(keyhole(hd - B / 2, o, vert, tri));
  cap(backRing, backHoles, false);
  if (solid) cap(rings[0], [], true); // pocket floor

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  if (signedVolume(g) < 0) flip(g);
  g.computeVertexNormals();

  // Face height under the letters, from the profile (the texture is smoothed
  // away under them): the inset from the nearest outer edge (mitred corners).
  const faceZ = (u: number) => {
    let z = -Infinity;
    for (let i = 1; i < front.length; i++) {
      const a = front[i - 1], b = front[i];
      if (u < Math.min(a.u, b.u) - 1e-6 || u > Math.max(a.u, b.u) + 1e-6) continue;
      z = Math.max(z, b.u === a.u ? Math.max(a.z, b.z) : a.z + ((b.z - a.z) * (u - a.u)) / (b.u - a.u));
    }
    return z;
  };
  const texts = extrudePlates(
    plates,
    (x, y) => faceZ(Math.max(0, Math.min(B, Math.min(hw - Math.abs(x), hd - Math.abs(y))))),
    LABEL_RAISE
  );
  return { geometry: g, texts, size, half: [hw, hd] };

  /**
   * Keyhole hanger in the back of the top rail: a round entry for a screw
   * head, a narrow slot the shank slides up into, and a pocket behind for the
   * head. Hung up, the frame drops so the screw rests at the top of the slot.
   * Builds the walls, pocket floor and ceiling; returns the outline at z = 0
   * for the back face to leave open.
   */
  function keyhole(
    railY: number,
    opt: FrameOptions,
    vtx: (x: number, y: number, z: number) => number,
    t: (a: number, b: number, c: number) => void
  ): number[] {
    const lipZ = 2; // material in front of the screw head
    const topZ = lipZ + Math.min(4, opt.depth - lipZ - 4);
    const R = 3.8, w = 1.8; // entry radius, slot half-width
    const yc = railY - 1.8, ys = railY + 3.8; // entry centre, slot top
    const h = Math.sqrt(R * R - w * w);
    const alpha = Math.atan2(h, w);
    const outline: [number, number][] = [];
    // Entry circle, the long way round from the slot's right side to its left.
    for (let k = 0; k <= 40; k++) {
      const a = alpha - (k / 40) * (Math.PI + 2 * alpha);
      outline.push([R * Math.cos(a), yc + R * Math.sin(a)]);
    }
    // Up the slot and round its top.
    for (let k = 0; k <= 12; k++) {
      const a = Math.PI - (k / 12) * Math.PI;
      outline.push([w * Math.cos(a), ys + w * Math.sin(a)]);
    }
    const pocket: [number, number][] = [
      [-4.25, railY - 6],
      [4.25, railY - 6],
      [4.25, railY + 6],
      [-4.25, railY + 6],
    ];
    const ccw = (l: [number, number][]) => {
      let a = 0;
      for (let i = 0; i < l.length; i++) {
        const [x1, y1] = l[i], [x2, y2] = l[(i + 1) % l.length];
        a += x1 * y2 - x2 * y1;
      }
      return a > 0 ? l : l.slice().reverse();
    };
    const K = ccw(outline), P = ccw(pocket);
    const K0 = K.map(([x, y]) => vtx(x, y, 0));
    const K1 = K.map(([x, y]) => vtx(x, y, lipZ));
    const P1 = P.map(([x, y]) => vtx(x, y, lipZ));
    const P2 = P.map(([x, y]) => vtx(x, y, topZ));
    // Walls face into the cut-out (left of each counter-clockwise edge).
    const walls = (lo: number[], hi: number[]) => {
      for (let j = 0; j < lo.length; j++) {
        const j1 = (j + 1) % lo.length;
        t(lo[j], hi[j], hi[j1]);
        t(lo[j], hi[j1], lo[j1]);
      }
    };
    walls(K0, K1);
    walls(P1, P2);
    cap(P1, [K1], true); // ledge the screw head hooks behind
    cap(P2, [], false); // pocket ceiling
    return K0;
  }
}

function signedVolume(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position");
  const idx = g.index!.array;
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    v +=
      p.getX(a) * (p.getY(b) * p.getZ(c) - p.getZ(b) * p.getY(c)) -
      p.getY(a) * (p.getX(b) * p.getZ(c) - p.getZ(b) * p.getX(c)) +
      p.getZ(a) * (p.getX(b) * p.getY(c) - p.getY(b) * p.getX(c));
  }
  return v / 6;
}

function flip(g: THREE.BufferGeometry) {
  const idx = g.index!.array as Uint32Array | Uint16Array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  g.index!.needsUpdate = true;
}

/** STL bytes of a frame (and its letters), ready for a slicer. STL has no
 *  colours, so the letters print in the frame's filament. */
export async function frameSTL(parts: THREE.BufferGeometry[]): Promise<Blob> {
  const { STLExporter } = await import("three/examples/jsm/exporters/STLExporter.js");
  const group = new THREE.Group();
  for (const g of parts) group.add(new THREE.Mesh(g));
  const data = new STLExporter().parse(group, { binary: true }) as DataView;
  return new Blob([data.buffer as ArrayBuffer], { type: "model/stl" });
}
