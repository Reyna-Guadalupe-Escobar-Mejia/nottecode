/**
 * Cámara de la pizarra: desplazamiento y zoom.
 * pantalla = pizarra × scale + (x, y)
 */
export class Viewport {
  static readonly MIN_SCALE = 0.2;
  static readonly MAX_SCALE = 5;

  x = 0;
  y = 0;
  scale = 1;

  toWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.x) / this.scale, y: (sy - this.y) / this.scale };
  }

  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
  }

  /** Zoom manteniendo fijo el punto de pantalla (sx, sy). */
  zoomAt(sx: number, sy: number, factor: number): void {
    const next = Math.min(Viewport.MAX_SCALE, Math.max(Viewport.MIN_SCALE, this.scale * factor));
    const k = next / this.scale;
    this.x = sx - (sx - this.x) * k;
    this.y = sy - (sy - this.y) * k;
    this.scale = next;
  }

  /** Vuelve al 100 % manteniendo el centro de la pantalla. */
  resetZoom(width: number, height: number): void {
    this.zoomAt(width / 2, height / 2, 1 / this.scale);
  }

  apply(ctx: CanvasRenderingContext2D, dpr: number): void {
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, dpr * this.x, dpr * this.y);
  }
}
