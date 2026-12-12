import { getStroke } from 'perfect-freehand';
import type { Stroke } from './types';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const pathCache = new WeakMap<Stroke, Path2D>();
const boundsCache = new WeakMap<Stroke, Bounds>();

function options(s: Stroke, last: boolean) {
  if (s.tool === 'laser') {
    return { size: s.size, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last };
  }
  // streamline = estabilizador: más alto, más suaviza el temblor de la mano (con un poco de retraso).
  if (s.tool === 'highlighter') {
    return { size: s.size, thinning: 0, smoothing: 0.6, streamline: 0.62, simulatePressure: false, last };
  }
  return {
    size: s.size,
    thinning: 0.6,
    smoothing: 0.6,
    streamline: 0.62,
    simulatePressure: !s.realPressure,
    last,
  };
}

/** Convierte el contorno de perfect-freehand en una figura suave. */
function outlineToPath(pts: number[][]): Path2D {
  const path = new Path2D();
  if (pts.length === 0) return path;
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  path.closePath();
  return path;
}

/** Figura de un trazo que se está dibujando (no se guarda en caché). */
export function livePath(s: Stroke): Path2D {
  if (s.glyphs) return strokePath(s);
  return outlineToPath(getStroke(s.points, options(s, false)));
}

/** Figura de un trazo terminado (en caché). */
export function strokePath(s: Stroke): Path2D {
  let p = pathCache.get(s);
  if (!p) {
    p = s.glyphs ? glyphsPath(s.glyphs) : outlineToPath(getStroke(s.points, options(s, true)));
    pathCache.set(s, p);
  }
  return p;
}

/** Une los contornos de un texto o fórmula en una sola figura. */
function glyphsPath(glyphs: NonNullable<Stroke['glyphs']>): Path2D {
  const path = new Path2D();
  for (const g of glyphs) {
    const m = g.m;
    path.addPath(new Path2D(g.d), m ? new DOMMatrix(m) : undefined);
  }
  return path;
}

/** Puntos en zigzag que cubren un rectángulo (para que el borrador alcance un texto en cualquier parte). */
export function coverPoints(b: Bounds, step: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  let flip = false;
  for (let y = b.minY; y <= b.maxY + 1e-9; y += step) {
    const row: [number, number, number][] = [];
    for (let x = b.minX; x <= b.maxX + 1e-9; x += step) row.push([x, y, 0.5]);
    row.push([b.maxX, y, 0.5]);
    out.push(...(flip ? row.reverse() : row));
    flip = !flip;
  }
  out.push([b.maxX, b.maxY, 0.5]);
  return out;
}

export function strokeBounds(s: Stroke): Bounds {
  let b = boundsCache.get(s);
  if (!b) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of s.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = s.size;
    b = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    boundsCache.set(s, b);
  }
  return b;
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** ¿El círculo (x, y, r) toca el trazo? Se usa para el borrador. */
export function hitStroke(s: Stroke, x: number, y: number, r: number): boolean {
  const b = strokeBounds(s);
  if (x + r < b.minX || x - r > b.maxX || y + r < b.minY || y - r > b.maxY) return false;
  const reach = r + s.size / 2;
  const pts = s.points;
  if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= reach;
  for (let i = 1; i < pts.length; i++) {
    if (distToSegment(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= reach) return true;
  }
  return false;
}
