import type { Point } from './types';

/**
 * Reconoce figuras dibujadas a mano (línea, círculo, elipse, triángulo, rectángulo, polígono)
 * y devuelve la versión perfecta como puntos de trazo. null si no parece ninguna figura.
 * Se usa al dejar el lápiz quieto al final del trazo.
 */
type V = [number, number];

export function perfectShape(points: Point[]): Point[] | null {
  const pts = dedupe(points.map(([x, y]) => [x, y] as V));
  if (pts.length < 5) return null;
  const len = pathLength(pts);
  const diag = bboxDiag(pts);
  if (len < 1e-6 || diag < 1e-6) return null;
  const start = pts[0], end = pts[pts.length - 1];
  const gap = dist(start, end);

  // Abierta: ¿es una línea recta?
  if (gap > 0.25 * len) {
    if (gap / len > 0.93 && maxDeviation(pts, start, end) < 0.06 * gap) return toPoints(densify(snapLine(start, end), false));
    return null;
  }

  // Cerrada: probar polígono (pocas esquinas) y elipse; quedarse con el que mejor encaja.
  const ring = pts.slice();
  const poly = closedPolygon(ring, 0.07 * diag);
  const polyErr = poly && poly.length >= 3 && poly.length <= 6 ? fitError(ring, poly, true) / diag : Infinity;
  const ell = fitEllipse(ring);
  const ellErr = ell ? ell.err : Infinity;

  if (polyErr < 0.035 && polyErr <= ellErr * 1.2) {
    let verts = poly!;
    if (verts.length === 4) verts = squareUp(verts);
    return toPoints(densify([...verts, verts[0], lerp(verts[0], verts[1], 0.04)], false));
  }
  if (ellErr < 0.09 && ell) {
    const { cx, cy, a, b, angle } = ell;
    const round = Math.min(a, b) / Math.max(a, b) > 0.85;
    const ra = round ? (a + b) / 2 : a, rb = round ? (a + b) / 2 : b;
    const t0 = Math.atan2(start[1] - cy, start[0] - cx) - angle;
    const out: V[] = [];
    const N = 96;
    for (let i = 0; i <= N + 3; i++) {
      const t = t0 + (i / N) * Math.PI * 2;
      const x = Math.cos(t) * ra, y = Math.sin(t) * rb;
      out.push([cx + x * Math.cos(angle) - y * Math.sin(angle), cy + x * Math.sin(angle) + y * Math.cos(angle)]);
    }
    return toPoints(out);
  }
  return null;
}

// ---------- utilidades ----------

const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function dedupe(pts: V[]): V[] {
  const out: V[] = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 1e-3) out.push(p);
  return out;
}

function pathLength(pts: V[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

function bboxDiag(pts: V[]): number {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

function segDist(p: V, a: V, b: V): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function maxDeviation(pts: V[], a: V, b: V): number {
  return Math.max(...pts.map((p) => segDist(p, a, b)));
}

/** Endereza líneas casi horizontales o verticales. */
function snapLine(a: V, b: V): V[] {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const deg = ((ang * 180) / Math.PI + 360) % 180;
  if (Math.min(deg, 180 - deg) < 6) return [a, [b[0], a[1]]];
  if (Math.abs(deg - 90) < 6) return [a, [a[0], b[1]]];
  return [a, b];
}

/** Simplificación Ramer–Douglas–Peucker. */
function rdp(pts: V[], eps: number): V[] {
  if (pts.length < 3) return pts;
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > max) (max = d), (idx = i);
  }
  if (max <= eps) return [pts[0], pts[pts.length - 1]];
  return [...rdp(pts.slice(0, idx + 1), eps).slice(0, -1), ...rdp(pts.slice(idx), eps)];
}

/** Vértices de una figura cerrada (sin repetir el primero al final). */
function closedPolygon(ring: V[], eps: number): V[] | null {
  // Empieza a partir del punto más lejano al inicio, para que el inicio no cuente como esquina falsa.
  let far = 0;
  for (let i = 1; i < ring.length; i++) if (dist(ring[i], ring[0]) > dist(ring[far], ring[0])) far = i;
  const loop = [...ring.slice(far), ...ring.slice(0, far), ring[far]];
  let verts = rdp(loop, eps).slice(0, -1);
  // Junta vértices muy cercanos y quita los que casi no doblan.
  const minSide = eps * 1.2;
  verts = verts.filter((v, i) => dist(v, verts[(i + 1) % verts.length]) > minSide);
  verts = verts.filter((v, i) => {
    const a = verts[(i - 1 + verts.length) % verts.length], b = verts[(i + 1) % verts.length];
    const a1 = Math.atan2(v[1] - a[1], v[0] - a[0]), a2 = Math.atan2(b[1] - v[1], b[0] - v[0]);
    let turn = Math.abs(a2 - a1);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    return turn > 0.35; // ~20°
  });
  return verts.length >= 3 ? verts : null;
}

function fitError(pts: V[], poly: V[], closed: boolean): number {
  let s = 0;
  for (const p of pts) {
    let best = Infinity;
    const n = closed ? poly.length : poly.length - 1;
    for (let i = 0; i < n; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    s += best;
  }
  return s / pts.length;
}

/** Si los ángulos son casi rectos, lo convierte en rectángulo (alineado si está casi derecho). */
function squareUp(v: V[]): V[] {
  const angles = v.map((p, i) => {
    const a = v[(i - 1 + 4) % 4], b = v[(i + 1) % 4];
    const u = [a[0] - p[0], a[1] - p[1]], w = [b[0] - p[0], b[1] - p[1]];
    return Math.acos((u[0] * w[0] + u[1] * w[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1])));
  });
  if (angles.some((a) => Math.abs(a - Math.PI / 2) > 0.3)) return v;
  // Orientación: la del lado más largo, enderezada si está cerca de horizontal/vertical.
  let best = 0;
  for (let i = 1; i < 4; i++) if (dist(v[i], v[(i + 1) % 4]) > dist(v[best], v[(best + 1) % 4])) best = i;
  let ang = Math.atan2(v[(best + 1) % 4][1] - v[best][1], v[(best + 1) % 4][0] - v[best][0]);
  const snap = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(ang - snap) < 0.12) ang = snap;
  const c = Math.cos(ang), s = Math.sin(ang);
  const local = v.map(([x, y]) => [x * c + y * s, -x * s + y * c]);
  const xs = local.map((p) => p[0]), ys = local.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  // Conserva el sentido en que se dibujó, empezando por la esquina más cercana al primer vértice.
  const corners: V[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x * c - y * s, x * s + y * c]);
  const area = (p: V[]) => p.reduce((acc, q, i) => acc + q[0] * p[(i + 1) % 4][1] - p[(i + 1) % 4][0] * q[1], 0);
  if (Math.sign(area(corners)) !== Math.sign(area(v))) corners.reverse();
  let k = 0;
  for (let i = 1; i < 4; i++) if (dist(corners[i], v[0]) < dist(corners[k], v[0])) k = i;
  return [...corners.slice(k), ...corners.slice(0, k)];
}

/** Elipse por momentos (análisis de componentes principales); err = desviación radial media. */
function fitEllipse(pts: V[]): { cx: number; cy: number; a: number; b: number; angle: number; err: number } | null {
  // Puntos repartidos de forma pareja a lo largo del trazo.
  const even = resample(pts, 64);
  const n = even.length;
  const cx = even.reduce((s, p) => s + p[0], 0) / n;
  const cy = even.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of even) {
    sxx += (x - cx) ** 2;
    syy += (y - cy) ** 2;
    sxy += (x - cx) * (y - cy);
  }
  sxx /= n; syy /= n; sxy /= n;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  if (l2 <= 0) return null;
  const angle = Math.abs(sxy) < 1e-9 ? (sxx >= syy ? 0 : Math.PI / 2) : Math.atan2(l1 - sxx, sxy);
  // En una elipse recorrida de forma pareja, la varianza a lo largo de un eje ≈ semieje² / 2.
  const a = Math.sqrt(2 * l1), b = Math.sqrt(2 * l2);
  let err = 0;
  for (const [x, y] of even) {
    const dx = x - cx, dy = y - cy;
    const u = dx * Math.cos(angle) + dy * Math.sin(angle);
    const v = -dx * Math.sin(angle) + dy * Math.cos(angle);
    err += Math.abs(Math.hypot(u / a, v / b) - 1);
  }
  return { cx, cy, a, b, angle, err: err / n };
}

function resample(pts: V[], n: number): V[] {
  const total = pathLength(pts);
  const step = total / n;
  const out: V[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length && out.length < n; i++) {
    let a = pts[i - 1];
    let d = dist(a, pts[i]);
    while (acc + d >= step && out.length < n) {
      const t = (step - acc) / d;
      a = lerp(a, pts[i], t);
      out.push(a);
      d = dist(a, pts[i]);
      acc = 0;
    }
    acc += d;
  }
  return out;
}

/** Puntos intermedios a lo largo de los lados, para que el trazo se dibuje parejo. */
function densify(verts: V[], close: boolean): V[] {
  const list = close ? [...verts, verts[0]] : verts;
  const out: V[] = [];
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i], b = list[i + 1];
    const n = Math.max(2, Math.ceil(dist(a, b) / 4));
    for (let k = 0; k < n; k++) out.push(lerp(a, b, k / n));
  }
  out.push(list[list.length - 1]);
  return out;
}

function toPoints(pts: V[]): Point[] {
  return pts.map(([x, y]) => [x, y, 0.5]);
}
