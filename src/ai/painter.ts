import type { Bounds } from '../board/geometry';
import type { BoardModel } from '../board/model';
import type { Renderer } from '../board/render';
import type { Point, Stroke } from '../board/types';
import type { Viewport } from '../board/viewport';

/**
 * El "pintor" de la IA: recibe trazos ideales (líneas, óvalos, flechas) y los dibuja
 * como una mano: con un temblor leve, presión variable y a velocidad de mano.
 *
 * Todas las medidas "px" son píxeles de pantalla; se pasan a unidades de pizarra
 * dividiendo entre la escala del zoom, para que se vean igual con cualquier zoom.
 */
export type P = [number, number];

export interface Pen {
  color: string;
  /** Grosor en px de pantalla. */
  size: number;
  /** 'laser' = puntero: se ve unos segundos y se borra solo. */
  tool?: 'pen' | 'highlighter' | 'laser';
}

interface Job {
  callId: string;
  stroke: Stroke;
  /** Puntos finales del trazo; se van revelando. */
  full: Point[];
  /** Longitud acumulada hasta cada punto. */
  dist: number[];
  /** Velocidad en unidades de pizarra por milisegundo. */
  speed: number;
  /** Pausa antes de empezar (ms), como cuando la mano se mueve al siguiente trazo. */
  delay: number;
  /** Texto o fórmula: se revela de izquierda a derecha en "ms" milisegundos. */
  reveal?: { minX: number; maxX: number; ms: number };
}

/** Velocidad de la mano (px de pantalla por segundo) y duración máxima de un trazo. */
const HAND_SPEED = 750;
const MAX_STROKE_MS = 1100;
const GAP_MS = 110;

export class Painter {
  private queue: Job[] = [];
  private current: { job: Job; start: number } | null = null;
  private frame = 0;

  constructor(
    private model: BoardModel,
    private viewport: Viewport,
    private renderer: Renderer,
  ) {}

  /** px de pantalla → unidades de pizarra. */
  px(n: number): number {
    return n / this.viewport.scale;
  }

  /** true mientras la IA está dibujando o tiene trazos pendientes. */
  get busy(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  /** Pone en cola un trazo ideal; se humaniza y se anima. */
  stroke(callId: string, pts: P[], pen: Pen, opts: { wobble?: number; first?: boolean } = {}): void {
    if (pts.length === 0) return;
    const tool = pen.tool ?? 'pen';
    let line = resample(pts, this.px(3));
    if (tool !== 'highlighter' && line.length > 2) line = chaikin(line, 2);
    line = wobble(line, this.px(opts.wobble ?? 0.55), this.px(80));
    const full = withPressure(line, tool === 'pen');
    const dist = [0];
    for (let i = 1; i < full.length; i++) {
      dist.push(dist[i - 1] + Math.hypot(full[i][0] - full[i - 1][0], full[i][1] - full[i - 1][1]));
    }
    const total = dist[dist.length - 1];
    const speed = Math.max(this.px(HAND_SPEED) / 1000, total / MAX_STROKE_MS);
    this.queue.push({
      callId,
      full,
      dist,
      speed,
      delay: opts.first ? 0 : GAP_MS,
      stroke: {
        id: crypto.randomUUID(),
        seq: 0,
        tool,
        color: pen.color,
        size: this.px(pen.size),
        points: [],
        realPressure: tool === 'pen',
        author: 'ai',
        createdAt: Date.now(),
      },
    });
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  /** Pone en cola un texto o fórmula ya armado (trazo con glyphs); se "escribe" de izquierda a derecha. */
  write(callId: string, stroke: Stroke, ms: number): void {
    const xs = stroke.points.map((p) => p[0]);
    this.queue.push({
      callId,
      stroke,
      full: stroke.points,
      dist: [],
      speed: 0,
      delay: GAP_MS,
      reveal: { minX: Math.min(...xs), maxX: Math.max(...xs), ms },
    });
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  /** Cancela lo que falta por dibujar de esas llamadas (p. ej. si la interrumpiste). */
  cancel(callIds?: string[]): void {
    const keep = (j: Job) => callIds !== undefined && !callIds.includes(j.callId);
    this.queue = this.queue.filter(keep);
    if (this.current && !keep(this.current.job)) {
      this.renderer.aiLive.delete(this.current.job.stroke);
      this.renderer.aiReveal.delete(this.current.job.stroke);
      this.current = null;
      this.renderer.invalidate(false);
    }
  }

  private tick = (now: number): void => {
    this.frame = 0;
    if (!this.current) {
      const job = this.queue.shift();
      if (!job) return;
      this.current = { job, start: now + job.delay };
      this.renderer.aiLive.add(job.stroke);
    }
    const { job, start } = this.current;
    let done: boolean;
    if (job.reveal) {
      const t = Math.min(1, Math.max(0, now - start) / job.reveal.ms);
      this.renderer.aiReveal.set(job.stroke, job.reveal.minX + (job.reveal.maxX - job.reveal.minX) * t);
      done = t >= 1;
    } else {
      const reach = Math.max(0, now - start) * job.speed;
      let n = 1;
      while (n < job.full.length && job.dist[n] <= reach) n++;
      job.stroke.points = job.full.slice(0, n);
      done = n >= job.full.length;
    }

    if (done) {
      this.renderer.aiLive.delete(job.stroke);
      this.renderer.aiReveal.delete(job.stroke);
      this.current = null;
      job.stroke.points = job.full;
      if (job.stroke.tool === 'laser') {
        this.renderer.finishLaser(job.stroke); // se desvanece solo, no se guarda
      } else {
        job.stroke.seq = this.model.nextSeq();
        job.stroke.createdAt = Date.now();
        this.model.add(job.stroke);
      }
    }
    this.renderer.invalidate(false);
    if (this.current || this.queue.length > 0) this.frame = requestAnimationFrame(this.tick);
  };

  // ---------- figuras ----------

  /** Óvalo a mano alzada alrededor de la caja: empieza arriba a la izquierda y se pasa un poco del cierre. */
  ellipse(callId: string, b: Bounds, pen: Pen): void {
    const pad = Math.max(this.px(7), 0.1 * Math.min(b.maxX - b.minX, b.maxY - b.minY));
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const rx = (b.maxX - b.minX) / 2 + pad * 1.3;
    const ry = (b.maxY - b.minY) / 2 + pad;
    const tilt = rand(-0.05, 0.05);
    const a0 = Math.PI * rand(1.05, 1.3); // arriba a la izquierda
    const sweep = Math.PI * 2 + rand(0.25, 0.45);
    const phase = rand(0, Math.PI * 2);
    const pts: P[] = [];
    const N = 72;
    for (let i = 0; i <= N; i++) {
      const t = a0 + (sweep * i) / N;
      // Pequeñas irregularidades y el final un poco "abierto", como un óvalo hecho a mano.
      const k = 1 + 0.022 * Math.sin(2 * t + phase) + 0.045 * (i / N);
      const x = Math.cos(t) * rx * k, y = Math.sin(t) * ry * k;
      pts.push([cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)]);
    }
    this.stroke(callId, pts, pen, { first: true });
  }

  underline(callId: string, b: Bounds, pen: Pen): void {
    const y = b.maxY + this.px(5) + 0.06 * (b.maxY - b.minY);
    const x0 = b.minX - this.px(4), x1 = b.maxX + this.px(6);
    const rise = (x1 - x0) * rand(-0.02, 0.01);
    const bow = this.px(rand(1, 3));
    this.stroke(callId, curve([x0, y], [x1, y + rise], bow), pen, { first: true });
  }

  /** Tachar: una línea encima (si es ancho) o una diagonal. */
  strike(callId: string, b: Bounds, pen: Pen): void {
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    if (w > 2.2 * h) {
      const y = (b.minY + b.maxY) / 2 + rand(-0.1, 0.1) * h;
      this.stroke(callId, curve([b.minX - this.px(3), y + h * 0.08], [b.maxX + this.px(3), y - h * 0.08], this.px(2)), pen, {
        first: true,
      });
    } else {
      this.stroke(callId, [[b.minX + w * 0.05, b.maxY - h * 0.05], [b.maxX - w * 0.05, b.minY + h * 0.05]], pen, {
        first: true,
      });
    }
  }

  cross(callId: string, b: Bounds, pen: Pen): void {
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    this.stroke(callId, [[b.minX + w * 0.04, b.minY + h * 0.06], [b.maxX - w * 0.03, b.maxY - h * 0.04]], pen, { first: true });
    this.stroke(callId, [[b.maxX - w * 0.05, b.minY + h * 0.03], [b.minX + w * 0.03, b.maxY - h * 0.06]], pen);
  }

  /** Recuadro a mano (para resultados finales): un solo trazo que se pasa un poco en la última esquina. */
  box(callId: string, b: Bounds, pen: Pen): void {
    const p = this.px(8);
    const x0 = b.minX - p, y0 = b.minY - p, x1 = b.maxX + p, y1 = b.maxY + p;
    const j = () => this.px(rand(-2, 2));
    this.stroke(
      callId,
      [[x0 + j(), y0 + j()], [x1 + j(), y0 + j()], [x1 + j(), y1 + j()], [x0 + j(), y1 + j()], [x0 + j(), y0 - this.px(4)]],
      pen,
      { first: true },
    );
  }

  /** Resaltador: pasadas horizontales que cubren la caja. */
  highlight(callId: string, b: Bounds, pen: Pen): void {
    const h = b.maxY - b.minY;
    // Una pasada por renglón (un renglón escrito mide unos 40–60 px).
    const rows = Math.max(1, Math.round(h / this.px(60)));
    const rowH = h / rows;
    for (let r = 0; r < rows; r++) {
      const y = b.minY + rowH * (r + 0.5);
      this.stroke(
        callId,
        [[b.minX - this.px(3), y + this.px(rand(-1, 1))], [b.maxX + this.px(3), y + this.px(rand(-1, 1))]],
        { color: pen.color, size: (rowH + this.px(rows > 1 ? 2 : 8)) * this.viewport.scale, tool: 'highlighter' },
        { wobble: 0.4, first: r === 0 },
      );
    }
  }

  /** Flecha con el cuerpo un poco curvo y la punta en un solo trazo (como "V"). */
  arrow(callId: string, from: P, to: P, pen: Pen): void {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (len < 1e-6) return;
    const body = curve(from, to, len * rand(-0.08, 0.08));
    this.stroke(callId, body, pen, { first: true });
    const [ax, ay] = body[body.length - 3];
    const back = Math.atan2(ay - to[1], ax - to[0]);
    const head = Math.min(Math.max(len * 0.18, this.px(12)), this.px(28));
    const wing = (s: number): P => [to[0] + Math.cos(back + s * 0.5) * head, to[1] + Math.sin(back + s * 0.5) * head];
    this.stroke(callId, [wing(1), to, wing(-1)], pen, { wobble: 0.4 });
  }
}

// ---------- utilidades de humanización ----------

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** Curva suave de a a b, arqueada "bow" unidades hacia un lado. */
export function curve(a: P, b: P, bow: number): P[] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const out: P[] = [];
  const N = 24;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const k = 4 * t * (1 - t) * bow;
    out.push([a[0] + dx * t + nx * k, a[1] + dy * t + ny * k]);
  }
  return out;
}

/** Puntos a distancia regular "step" a lo largo de la línea. */
export function resample(pts: P[], step: number): P[] {
  if (pts.length < 2) return pts.slice();
  const out: P[] = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const seg = Math.hypot(bx - ax, by - ay);
    let d = step - carry;
    while (d <= seg) {
      const t = d / seg;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      d += step;
    }
    carry = seg - (d - step);
  }
  const last = pts[pts.length - 1];
  const tail = out[out.length - 1];
  if (tail[0] !== last[0] || tail[1] !== last[1]) out.push(last);
  return out;
}

/** Suaviza las esquinas (algoritmo de Chaikin), conservando los extremos. */
function chaikin(pts: P[], iterations: number): P[] {
  let cur = pts;
  for (let k = 0; k < iterations; k++) {
    const next: P[] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const [ax, ay] = cur[i], [bx, by] = cur[i + 1];
      next.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

/** Temblor de mano: desplaza los puntos de lado con ondas suaves e irregulares. */
function wobble(pts: P[], amp: number, wavelength: number): P[] {
  if (pts.length < 3 || amp <= 0) return pts;
  const f1 = (Math.PI * 2) / wavelength, f2 = f1 * 2.7;
  const p1 = rand(0, 6.3), p2 = rand(0, 6.3);
  let s = 0;
  return pts.map((p, i) => {
    if (i > 0) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const off = amp * (Math.sin(s * f1 + p1) + 0.5 * Math.sin(s * f2 + p2));
    return [p[0] - (dy / len) * off, p[1] + (dx / len) * off];
  });
}

/** Presión de lápiz: entra suave, varía un poco y se levanta al final. */
function withPressure(pts: P[], pen: boolean): Point[] {
  const n = pts.length;
  const ph = rand(0, 6.3);
  return pts.map(([x, y], i) => {
    if (!pen) return [x, y, 0.5];
    const t = n > 1 ? i / (n - 1) : 0.5;
    const ramp = Math.min(1, t / 0.12, (1 - t) / 0.15);
    const p = 0.3 + 0.3 * Math.max(0, ramp) + 0.06 * Math.sin(t * 9 + ph);
    return [x, y, Math.min(1, Math.max(0.15, p))];
  });
}
