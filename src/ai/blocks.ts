import { intersects, strokeBounds, type Bounds } from '../board/geometry';
import type { Stroke } from '../board/types';

/**
 * "Mapa de bloques": agrupa la escritura de la persona en bloques (un término, un número, una fracción…)
 * y los numera en orden de lectura. Los números se dibujan solo en la imagen que ve la IA, así la IA
 * puede decir "encierra el bloque 7" y la app sabe exactamente dónde está, en vez de adivinar coordenadas.
 */
export interface Block {
  id: number;
  b: Bounds;
}

export const LABEL_COLOR = '#7b2cbf';

export function findBlocks(strokes: readonly Stroke[], area: Bounds): Block[] {
  // Cajas ajustadas a la tinta (sin el margen del grosor).
  const items: Bounds[] = [];
  for (const s of strokes) {
    if (s.author === 'ai' || s.tool === 'laser') continue;
    const sb = strokeBounds(s);
    if (!intersects(sb, area)) continue;
    const p = s.size / 2;
    items.push({ minX: sb.minX + p, minY: sb.minY + p, maxX: sb.maxX - p, maxY: sb.maxY - p });
  }
  if (items.length === 0) return [];

  // Altura típica de un número o letra grande: el percentil 75 de las alturas de los trazos
  // (la mediana sale baja por los signos planos como "=", "-" o "+").
  const hs = items.map((b) => b.maxY - b.minY).sort((a, b) => a - b);
  const letter = Math.max(hs[Math.floor(hs.length * 0.75)], 1e-6);

  // Une trazos que forman un mismo término (unión de conjuntos).
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (sameTerm(items[i], items[j], letter)) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Bounds>();
  items.forEach((b, i) => {
    const r = find(i);
    const g = groups.get(r);
    groups.set(r, g ? union(g, b) : { ...b });
  });

  // Bloques que quedaron uno encima de otro (p. ej. un trazo largo) se juntan.
  let blocks = [...groups.values()];
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        if (overlapRatio(blocks[i], blocks[j]) > 0.5) {
          blocks[i] = union(blocks[i], blocks[j]);
          blocks.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }

  // Orden de lectura: por renglones de arriba abajo, y en cada renglón de izquierda a derecha.
  blocks.sort((a, b) => cy(a) - cy(b));
  const rows: Bounds[][] = [];
  for (const b of blocks) {
    const row = rows[rows.length - 1];
    const top = row?.[0];
    if (row && top && cy(b) >= Math.min(...row.map((r) => r.minY)) && cy(b) <= Math.max(...row.map((r) => r.maxY))) {
      row.push(b);
    } else {
      rows.push([b]);
    }
  }
  blocks = rows.flatMap((r) => r.sort((a, b) => a.minX - b.minX));
  return blocks.map((b, i) => ({ id: i + 1, b }));
}

/** ¿Estos dos trazos son parte del mismo término? */
function sameTerm(a: Bounds, b: Bounds, letter: number): boolean {
  const ha = Math.max(a.maxY - a.minY, letter * 0.25);
  const hb = Math.max(b.maxY - b.minY, letter * 0.25);
  const wa = Math.max(a.maxX - a.minX, letter * 0.25);
  const wb = Math.max(b.maxX - b.minX, letter * 0.25);
  const vOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const hOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const hGap = -hOverlap;
  const vGap = -vOverlap;
  // En el mismo renglón y muy juntos (letras de una misma palabra o número).
  if (vOverlap > 0.3 * Math.min(ha, hb) && hGap <= 0.5 * letter) return true;
  // Uno encima del otro y muy cerca (signo =, fracciones, el punto de la i).
  if (hOverlap > 0.3 * Math.min(wa, wb) && vGap <= 0.3 * letter) return true;
  // En diagonal y casi tocándose (exponentes y subíndices).
  if (Math.hypot(Math.max(0, hGap), Math.max(0, vGap)) <= 0.3 * letter) return true;
  return false;
}

function union(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function overlapRatio(a: Bounds, b: Bounds): number {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const small = Math.min(area(a), area(b));
  return small > 0 ? (ix * iy) / small : 0;
}

const area = (b: Bounds) => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY);
const cy = (b: Bounds) => (b.minY + b.maxY) / 2;

/** Dibuja los números de bloque (pequeños, morados) en la imagen que se manda a la IA. */
export function drawLabels(canvas: HTMLCanvasElement, blocks: Block[], view: Bounds, ppu: number): void {
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textBaseline = 'bottom';
  ctx.lineJoin = 'round';
  for (const { id, b } of blocks) {
    const text = String(id);
    const w = ctx.measureText(text).width;
    // Arriba a la izquierda del bloque, sin taparlo.
    const x = Math.max(1, (b.minX - view.minX) * ppu - w - 2);
    const y = Math.max(14, (b.minY - view.minY) * ppu + 4);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(text, x, y);
  }
}
