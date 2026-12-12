/**
 * "Compartir pantalla" con la IA: cuando la pizarra cambia, manda una imagen
 * de lo que tienes en pantalla. Como mucho una imagen cada MIN_INTERVAL ms,
 * y solo si cambió algo (para no gastar tokens de más).
 */
const MIN_INTERVAL = 1500;
const QUIET = 500;
export const MAX_SIDE = 1024;

export class BoardVision {
  /** Si es false, la IA deja de recibir imágenes (botón del ojo). */
  enabled = true;
  private timer = 0;
  private last = 0;
  private lastImage = '';

  constructor(
    private isActive: () => boolean,
    private snapshot: () => HTMLCanvasElement,
    private send: (base64Jpeg: string) => void,
  ) {}

  /** La pizarra o la vista cambiaron. */
  changed(): void {
    if (!this.enabled || !this.isActive() || this.timer) return;
    const wait = Math.max(QUIET, this.last + MIN_INTERVAL - Date.now());
    this.timer = window.setTimeout(() => this.flush(), wait);
  }

  /** Manda la imagen ya (al empezar la llamada o al volver a activar el ojo). */
  sendNow(): void {
    clearTimeout(this.timer);
    this.timer = 0;
    this.lastImage = '';
    this.flush();
  }

  private flush(): void {
    this.timer = 0;
    if (!this.enabled || !this.isActive()) return;
    const data = this.snapshot().toDataURL('image/jpeg', 0.8).split(',')[1];
    if (data === this.lastImage) return;
    this.lastImage = data;
    this.last = Date.now();
    this.send(data);
  }
}
