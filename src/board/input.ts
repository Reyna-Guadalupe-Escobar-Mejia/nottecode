import type { BoardModel } from './model';
import type { Renderer } from './render';
import type { Stroke } from './types';
import type { Viewport } from './viewport';
import { hitStroke } from './geometry';
import { perfectShape } from './shapes';
import type { ToolState } from '../state';

interface Pt {
  x: number;
  y: number;
}

/** Cuánto hay que dejar quieto el lápiz al final para que la figura se perfeccione. */
const HOLD_MS = 550;
const HOLD_STILL_PX = 6;
const MIN_SHAPE_PX = 50;
const TAP_MAX_MS = 300;
const TAP_MAX_MOVE = 12;

/**
 * Traduce el lápiz, los dedos y el mouse en acciones:
 * - Apple Pencil (o mouse izquierdo): dibuja / resalta / borra
 * - 1 dedo: mover la pizarra · 2 dedos: zoom y mover
 * - Toque con 2 dedos: deshacer · toque con 3 dedos: rehacer
 * - Mouse: rueda = mover, Ctrl + rueda = zoom, botón derecho/central = mover
 * Mientras el lápiz dibuja se ignoran los dedos (la palma no hace nada).
 */
export class BoardInput {
  private drawingId: number | null = null;
  private current: Stroke | null = null;
  private erasing: Set<string> | null = null;

  private touches = new Map<number, Pt>();
  private ref: { mid: Pt; dist: number } | null = null;
  private gesture: { start: number; maxTouches: number; moved: number } | null = null;
  private mousePan: { id: number; last: Pt } | null = null;
  /** Figuras perfectas: si el lápiz se queda quieto al final del trazo, se endereza la figura. */
  private holdTimer = 0;
  private holdAnchor: Pt | null = null;
  private snapped = false;

  constructor(
    private el: HTMLElement,
    private model: BoardModel,
    private viewport: Viewport,
    private renderer: Renderer,
    private tools: ToolState,
    private onViewChange: () => void,
    /** Se llama mientras usas el puntero (para que la IA vea lo que señalas). */
    private onLaser: () => void = () => {},
  ) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Sigue recibiendo el puntero aunque salga del lienzo (si el navegador lo permite). */
  private capture(e: PointerEvent): void {
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Algunos punteros no se pueden capturar; se sigue funcionando sin captura.
    }
  }

  private pos(e: PointerEvent | WheelEvent): Pt {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // ---------- eventos ----------

  private down = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.drawingId !== null) return; // palma mientras se escribe
      this.capture(e);
      this.touches.set(e.pointerId, this.pos(e));
      this.gesture ??= { start: e.timeStamp, maxTouches: 0, moved: 0 };
      this.gesture.maxTouches = Math.max(this.gesture.maxTouches, this.touches.size);
      this.resetRef();
      return;
    }

    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      this.capture(e);
      this.mousePan = { id: e.pointerId, last: this.pos(e) };
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.drawingId !== null) return;

    // El lápiz manda: cancela cualquier gesto con los dedos.
    this.touches.clear();
    this.gesture = null;
    this.ref = null;

    this.drawingId = e.pointerId;
    this.capture(e);

    const tool = this.tools.tool;
    if (tool === 'eraser') {
      this.erasing = new Set();
      this.eraseAt(e);
    } else {
      const laser = tool === 'laser';
      this.current = {
        id: crypto.randomUUID(),
        seq: laser ? 0 : this.model.nextSeq(), // el puntero no se guarda
        tool,
        color: this.tools.color,
        size: this.tools.size / this.viewport.scale,
        points: [],
        realPressure: e.pointerType === 'pen' && !laser,
        author: 'user',
        createdAt: Date.now(),
      };
      this.addPoint(e);
      this.renderer.live = this.current;
    }
    this.renderer.invalidate(false);
  };

  private move = (e: PointerEvent): void => {
    if (this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, this.pos(e));
      this.touchMove();
      return;
    }

    if (this.mousePan && this.mousePan.id === e.pointerId) {
      const p = this.pos(e);
      this.viewport.pan(p.x - this.mousePan.last.x, p.y - this.mousePan.last.y);
      this.mousePan.last = p;
      this.onViewChange();
      return;
    }

    if (e.pointerId !== this.drawingId) return;
    const events = e.getCoalescedEvents?.() ?? [];
    for (const ev of events.length > 0 ? events : [e]) {
      if (this.current) this.addPoint(ev);
      else if (this.erasing) this.eraseAt(ev);
    }
    this.renderer.invalidate(this.erasing !== null);
    if (this.current?.tool === 'laser') this.onLaser();
  };

  private up = (e: PointerEvent): void => {
    if (this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId);
      if (this.touches.size === 0) {
        this.finishGesture(e.timeStamp, e.type === 'pointercancel');
      } else {
        this.resetRef();
      }
      return;
    }

    if (this.mousePan && this.mousePan.id === e.pointerId) {
      this.mousePan = null;
      return;
    }

    if (e.pointerId !== this.drawingId) return;
    this.drawingId = null;
    this.stopHold();

    if (this.current) {
      const stroke = this.current;
      this.current = null;
      this.renderer.live = null;
      if (stroke.tool === 'laser') {
        this.renderer.finishLaser(stroke);
        this.onLaser();
      } else if (stroke.points.length > 0) {
        this.model.add(stroke);
      }
    }

    if (this.erasing) {
      const ids = this.erasing;
      this.erasing = null;
      this.renderer.eraserCursor = null;
      this.renderer.hidden.clear();
      this.model.remove(this.model.strokes.filter((s) => ids.has(s.id)));
    }
    this.renderer.invalidate();
  };

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const p = this.pos(e);
      this.viewport.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.01));
    } else {
      this.viewport.pan(-e.deltaX, -e.deltaY);
    }
    this.onViewChange();
  };

  // ---------- dibujo y borrador ----------

  private addPoint(e: PointerEvent): void {
    if (this.snapped) return; // la figura ya se enderezó: se queda así hasta levantar el lápiz
    const p = this.pos(e);
    const w = this.viewport.toWorld(p.x, p.y);
    const pressure = e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 0.5;
    this.current!.points.push([w.x, w.y, pressure]);
    this.watchHold(p);
  }

  /** Reinicia la cuenta cada vez que el lápiz se mueve de verdad (más de unos píxeles). */
  private watchHold(p: Pt): void {
    if (this.current?.tool !== 'pen' && this.current?.tool !== 'highlighter') return;
    if (this.holdAnchor && Math.hypot(p.x - this.holdAnchor.x, p.y - this.holdAnchor.y) < HOLD_STILL_PX) return;
    this.holdAnchor = p;
    clearTimeout(this.holdTimer);
    this.holdTimer = window.setTimeout(() => this.perfect(), HOLD_MS);
  }

  private perfect(): void {
    const s = this.current;
    if (!s || this.snapped) return;
    // Solo figuras de buen tamaño: así no se "corrigen" letras al hacer una pausa escribiendo.
    const xs = s.points.map((p) => p[0]), ys = s.points.map((p) => p[1]);
    const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (diag * this.viewport.scale < MIN_SHAPE_PX) return;
    const shape = perfectShape(s.points);
    if (!shape) return;
    s.points = shape;
    s.realPressure = true; // grosor parejo
    this.snapped = true;
    this.renderer.invalidate(false);
  }

  private stopHold(): void {
    clearTimeout(this.holdTimer);
    this.holdAnchor = null;
    this.snapped = false;
  }

  private eraseAt(e: PointerEvent): void {
    const p = this.pos(e);
    const w = this.viewport.toWorld(p.x, p.y);
    const radius = this.tools.size;
    const r = radius / this.viewport.scale;
    this.renderer.eraserCursor = { x: p.x, y: p.y, r: radius };
    for (const s of this.model.strokes) {
      if (!this.erasing!.has(s.id) && hitStroke(s, w.x, w.y, r)) {
        this.erasing!.add(s.id);
        this.renderer.hidden.add(s.id);
      }
    }
  }

  // ---------- gestos con los dedos ----------

  private snapshot(): { mid: Pt; dist: number } | null {
    const pts = [...this.touches.values()];
    if (pts.length === 0) return null;
    if (pts.length === 1) return { mid: pts[0], dist: 0 };
    const [a, b] = pts;
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  private resetRef(): void {
    this.ref = this.snapshot();
  }

  private touchMove(): void {
    const now = this.snapshot();
    if (!now || !this.ref) {
      this.ref = now;
      return;
    }
    const dx = now.mid.x - this.ref.mid.x;
    const dy = now.mid.y - this.ref.mid.y;
    this.viewport.pan(dx, dy);
    if (this.touches.size >= 2 && this.ref.dist > 0) {
      this.viewport.zoomAt(now.mid.x, now.mid.y, now.dist / this.ref.dist);
    }
    if (this.gesture) this.gesture.moved += Math.hypot(dx, dy) + Math.abs(now.dist - this.ref.dist);
    this.ref = now;
    this.onViewChange();
  }

  private finishGesture(time: number, cancelled: boolean): void {
    const g = this.gesture;
    this.gesture = null;
    this.ref = null;
    if (!g || cancelled) return;
    const isTap = time - g.start < TAP_MAX_MS && g.moved < TAP_MAX_MOVE;
    if (!isTap) return;
    if (g.maxTouches === 2) this.model.undo();
    else if (g.maxTouches === 3) this.model.redo();
  }
}
