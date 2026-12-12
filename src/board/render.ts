import type { Stroke } from './types';
import type { Viewport } from './viewport';
import { intersects, livePath, strokeBounds, strokePath, type Bounds } from './geometry';

export type Background = 'liso' | 'cuadricula' | 'rayas';

const PAPER = '#fbfaf7';
const LINE = '#e3ded2';
const GRID = 32;
const ROW = 40;

/** Puntero: color, cuánto se queda quieto tras el último trazo y cuánto tarda en desvanecerse. */
export const LASER_COLOR = '#ff2d55';
const LASER_HOLD_MS = 1500;
const LASER_FADE_MS = 800;

/**
 * Dibuja la pizarra en dos capas:
 * - base: fondo y trazos terminados (se redibuja al cambiar algo o mover la cámara)
 * - live: el trazo que estás haciendo y el cursor del borrador (se redibuja en cada movimiento)
 */
export class Renderer {
  background: Background = 'cuadricula';
  /** Trazos ocultos temporalmente (los que el borrador está tocando). */
  readonly hidden = new Set<string>();
  /** Trazo en curso. */
  live: Stroke | null = null;
  /** Círculo del borrador, en coordenadas de pantalla. */
  eraserCursor: { x: number; y: number; r: number } | null = null;
  /** Trazos que la IA está dibujando en este momento (animados). */
  readonly aiLive = new Set<Stroke>();
  /** Textos de la IA a medio escribir: hasta qué x (de la pizarra) ya se ven. */
  readonly aiReveal = new Map<Stroke, number>();
  /** Trazos del puntero ya terminados (se desvanecen juntos tras un momento sin usarlo). */
  private lasers: Stroke[] = [];
  private laserEnd = 0;
  /** Se llama cuando los trazos del puntero terminan de desaparecer. */
  onLasersGone: () => void = () => {};

  width = 0;
  height = 0;
  private dpr = 1;
  private baseCtx: CanvasRenderingContext2D;
  private liveCtx: CanvasRenderingContext2D;
  private baseDirty = true;
  private frame = 0;

  constructor(
    private baseCanvas: HTMLCanvasElement,
    private liveCanvas: HTMLCanvasElement,
    private viewport: Viewport,
    private getStrokes: () => readonly Stroke[],
  ) {
    this.baseCtx = baseCanvas.getContext('2d')!;
    this.liveCtx = liveCanvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    for (const c of [this.baseCanvas, this.liveCanvas]) {
      c.width = Math.round(this.width * this.dpr);
      c.height = Math.round(this.height * this.dpr);
    }
    this.invalidate();
  }

  /** Pide redibujar. base=false solo redibuja la capa del trazo en curso. */
  invalidate(base = true): void {
    if (base) this.baseDirty = true;
    if (!this.frame) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.baseDirty) this.drawBase();
        this.drawLive();
      });
    }
  }

  /** Un trazo del puntero terminó: queda a la vista y luego se desvanece. */
  finishLaser(stroke: Stroke): void {
    this.lasers.push(stroke);
    this.laserEnd = performance.now();
    this.invalidate(false);
  }

  /** Opacidad de los trazos del puntero: 1 enteros, 0 ya desaparecidos. */
  private laserAlpha(now = performance.now()): number {
    if (this.live?.tool === 'laser') return 1; // mientras sigues señalando, no se borra nada
    if (this.lasers.length === 0) return 0;
    const t = now - this.laserEnd - LASER_HOLD_MS;
    return t <= 0 ? 1 : Math.max(0, 1 - t / LASER_FADE_MS);
  }

  /** Trazos del puntero visibles ahora (se incluyen en la imagen que ve la IA). */
  visibleLasers(): Stroke[] {
    const out = this.laserAlpha() > 0 ? [...this.lasers] : [];
    if (this.live?.tool === 'laser' && this.live.points.length > 0) out.push(this.live);
    return out;
  }

  private visibleWorld(): Bounds {
    const a = this.viewport.toWorld(0, 0);
    const b = this.viewport.toWorld(this.width, this.height);
    return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
  }

  private drawBase(): void {
    this.baseDirty = false;
    const ctx = this.baseCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.baseCanvas.width, this.baseCanvas.height);

    this.viewport.apply(ctx, this.dpr);
    const view = this.visibleWorld();
    drawBackground(ctx, view, this.viewport.scale, this.background);

    for (const s of this.getStrokes()) {
      if (this.hidden.has(s.id) || !intersects(strokeBounds(s), view)) continue;
      paintStroke(ctx, s, strokePath(s));
    }
  }

  private drawLive(): void {
    const ctx = this.liveCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);

    if (this.lasers.length > 0) {
      const alpha = this.laserAlpha();
      if (alpha <= 0) {
        this.lasers = [];
        this.onLasersGone();
      } else {
        this.viewport.apply(ctx, this.dpr);
        for (const s of this.lasers) paintLaser(ctx, strokePath(s), alpha, this.dpr);
        this.invalidate(false); // sigue animando hasta que desaparezcan
      }
    }

    for (const s of this.aiLive) {
      if (s.points.length === 0) continue;
      this.viewport.apply(ctx, this.dpr);
      if (s.tool === 'laser') {
        paintLaser(ctx, livePath(s), 1, this.dpr);
      } else if (s.glyphs) {
        // Texto que se va escribiendo de izquierda a derecha.
        const b = strokeBounds(s);
        const x = this.aiReveal.get(s) ?? b.maxX;
        ctx.save();
        ctx.beginPath();
        ctx.rect(b.minX - 50, b.minY - 50, x - b.minX + 50, b.maxY - b.minY + 100);
        ctx.clip();
        ctx.fillStyle = s.color;
        ctx.fill(strokePath(s));
        ctx.restore();
      } else {
        ctx.fillStyle = s.color;
        ctx.fill(livePath(s));
      }
    }

    if (this.live && this.live.points.length > 0) {
      this.viewport.apply(ctx, this.dpr);
      if (this.live.tool === 'laser') {
        paintLaser(ctx, livePath(this.live), 1, this.dpr);
      } else {
        // La capa live usa mix-blend-mode: multiply (CSS), así el resaltador se ve igual que al terminar.
        ctx.fillStyle = this.live.color;
        ctx.fill(livePath(this.live));
      }
    }

    if (this.eraserCursor) {
      const { x, y, r } = this.eraserCursor;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

/** Líneas del fondo dentro del rectángulo v (coordenadas de pizarra). */
export function drawBackground(ctx: CanvasRenderingContext2D, v: Bounds, scale: number, bg: Background): void {
  if (bg === 'liso') return;
  const step = bg === 'cuadricula' ? GRID : ROW;
  if (step * scale < 6) return; // demasiado alejado: no se ve
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1 / scale;
  ctx.beginPath();
  for (let y = Math.floor(v.minY / step) * step; y <= v.maxY; y += step) {
    ctx.moveTo(v.minX, y);
    ctx.lineTo(v.maxX, y);
  }
  if (bg === 'cuadricula') {
    for (let x = Math.floor(v.minX / step) * step; x <= v.maxX; x += step) {
      ctx.moveTo(x, v.minY);
      ctx.lineTo(x, v.maxY);
    }
  }
  ctx.stroke();
}

/**
 * Dibuja los trazos en un lienzo aparte (para exportar o hacer miniaturas).
 * pixelsPerUnit: cuántos píxeles por unidad de pizarra.
 */
export function renderImage(
  strokes: readonly Stroke[],
  bg: Background,
  area: Bounds,
  pixelsPerUnit: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((area.maxX - area.minX) * pixelsPerUnit));
  canvas.height = Math.max(1, Math.round((area.maxY - area.minY) * pixelsPerUnit));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(pixelsPerUnit, 0, 0, pixelsPerUnit, -area.minX * pixelsPerUnit, -area.minY * pixelsPerUnit);
  drawBackground(ctx, area, pixelsPerUnit, bg);
  for (const s of strokes) paintStroke(ctx, s, strokePath(s));
  return canvas;
}

/** Rectángulo que contiene todos los trazos, con margen. null si no hay trazos. */
export function contentBounds(strokes: readonly Stroke[], pad = 40): Bounds | null {
  if (strokes.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    const b = strokeBounds(s);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

/** Trazo del puntero: rojo brillante con resplandor. */
function paintLaser(ctx: CanvasRenderingContext2D, path: Path2D, alpha: number, dpr: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = LASER_COLOR;
  ctx.shadowBlur = 10 * dpr;
  ctx.fillStyle = LASER_COLOR;
  ctx.fill(path);
  ctx.restore();
}

export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, path: Path2D): void {
  ctx.fillStyle = s.color;
  if (s.tool === 'highlighter') {
    // "multiply": el resaltador tiñe sin tapar la tinta, como uno de verdad.
    ctx.globalCompositeOperation = 'multiply';
    ctx.fill(path);
    ctx.globalCompositeOperation = 'source-over';
  } else {
    ctx.fill(path);
  }
}
