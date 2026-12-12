import type { Stroke } from './types';
import type { Viewport } from './viewport';
import { intersects, livePath, strokeBounds, strokePath, type Bounds } from './geometry';

export type Background = 'liso' | 'cuadricula' | 'rayas';

const PAPER = '#fbfaf7';
const LINE = '#e3ded2';
const GRID = 32;
const ROW = 40;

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
    this.drawBackground(ctx, view);

    for (const s of this.getStrokes()) {
      if (this.hidden.has(s.id) || !intersects(strokeBounds(s), view)) continue;
      paint(ctx, s, strokePath(s));
    }
  }

  private drawBackground(ctx: CanvasRenderingContext2D, v: Bounds): void {
    if (this.background === 'liso') return;
    const step = this.background === 'cuadricula' ? GRID : ROW;
    if (step * this.viewport.scale < 6) return; // demasiado alejado: no se ve
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1 / this.viewport.scale;
    ctx.beginPath();
    for (let y = Math.floor(v.minY / step) * step; y <= v.maxY; y += step) {
      ctx.moveTo(v.minX, y);
      ctx.lineTo(v.maxX, y);
    }
    if (this.background === 'cuadricula') {
      for (let x = Math.floor(v.minX / step) * step; x <= v.maxX; x += step) {
        ctx.moveTo(x, v.minY);
        ctx.lineTo(x, v.maxY);
      }
    }
    ctx.stroke();
  }

  private drawLive(): void {
    const ctx = this.liveCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);

    if (this.live && this.live.points.length > 0) {
      this.viewport.apply(ctx, this.dpr);
      // La capa live usa mix-blend-mode: multiply (CSS), así el resaltador se ve igual que al terminar.
      ctx.fillStyle = this.live.color;
      ctx.fill(livePath(this.live));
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

function paint(ctx: CanvasRenderingContext2D, s: Stroke, path: Path2D): void {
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
