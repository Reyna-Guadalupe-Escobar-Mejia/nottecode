import opentype from 'opentype.js';
import caveatUrl from '@fontsource/caveat/files/caveat-latin-400-normal.woff?url';
import type { Glyph } from '../board/types';

/**
 * Convierte texto (con letra manuscrita "Caveat") y fórmulas LaTeX (MathJax) en contornos
 * listos para la pizarra. Todo se mide en unidades de la pizarra, con el origen arriba a la izquierda.
 */
export interface Written {
  glyphs: Glyph[];
  w: number;
  h: number;
}

let fontPromise: Promise<opentype.Font> | null = null;

function font(): Promise<opentype.Font> {
  fontPromise ??= fetch(caveatUrl)
    .then((r) => r.arrayBuffer())
    .then((buf) => opentype.parse(buf));
  // Si falla (sin conexión la primera vez), se puede volver a intentar.
  fontPromise.catch(() => (fontPromise = null));
  return fontPromise;
}

/** Carga la letra y el motor de fórmulas de antemano, para que la primera vez que la IA escriba no haya espera. */
export function preloadWriting(): void {
  void font().catch(() => {});
  (globalThis as any).PACKAGE_VERSION ??= '3';
  void import('./mathjax').catch(() => {});
}

/** Texto manuscrito; "size" es la altura de la letra (em) en unidades de la pizarra. Admite saltos de línea. */
export async function writeText(text: string, size: number): Promise<Written> {
  const f = await font();
  const scale = size / f.unitsPerEm;
  const ascent = f.ascender * scale;
  const descent = -f.descender * scale;
  const lineH = (ascent + descent) * 1.05;
  const glyphs: Glyph[] = [];
  let w = 0;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const y = ascent + i * lineH;
    const d = f.getPath(line, 0, y, size).toPathData(3);
    if (d) glyphs.push({ d });
    w = Math.max(w, f.getAdvanceWidth(line, size));
  });
  return { glyphs, w, h: lineH * lines.length };
}

/** Caracteres que la letra manuscrita no tiene (p. ej. griegas): mejor escribirlos como fórmula. */
export async function missingChars(text: string): Promise<string[]> {
  const f = await font();
  const out = new Set<string>();
  for (const ch of text) if (ch.trim() && f.charToGlyphIndex(ch) === 0) out.add(ch);
  return [...out];
}

/** Fórmula LaTeX; "size" es el tamaño de letra (em) en unidades de la pizarra. */
export async function writeFormula(tex: string, size: number): Promise<Written> {
  // MathJax busca su versión con "require" (solo existe en Node) salvo que ya esté definida.
  (globalThis as any).PACKAGE_VERSION ??= '3';
  const { texToSvg } = await import('./mathjax');
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
  holder.innerHTML = texToSvg(tex);
  document.body.append(holder);
  try {
    const svg = holder.querySelector('svg');
    if (!svg) throw new Error('No se pudo escribir la fórmula.');
    const err = svg.querySelector('[data-mjx-error]');
    if (err) throw new Error(`Error en el LaTeX: ${err.getAttribute('data-mjx-error')}`);
    const vb = svg.viewBox.baseVal;
    // MathJax usa 1000 unidades por em.
    const k = size / 1000;
    const base = new DOMMatrix([k, 0, 0, k, -vb.x * k, -vb.y * k]);
    const toUser = svg.getScreenCTM()!.inverse();
    const glyphs: Glyph[] = [];
    for (const el of svg.querySelectorAll<SVGGraphicsElement>('path, rect')) {
      let d: string;
      if (el instanceof SVGRectElement) {
        const x = el.x.baseVal.value, y = el.y.baseVal.value;
        const w = el.width.baseVal.value, h = el.height.baseVal.value;
        if (w <= 0 || h <= 0) continue;
        d = `M${x} ${y}h${w}v${h}h${-w}Z`;
      } else {
        d = el.getAttribute('d') ?? '';
        if (!d.trim()) continue;
      }
      const m = base.multiply(toUser.multiply(el.getScreenCTM()!));
      glyphs.push({ d, m: [m.a, m.b, m.c, m.d, m.e, m.f] });
    }
    return { glyphs, w: vb.width * k, h: vb.height * k };
  } finally {
    holder.remove();
  }
}
