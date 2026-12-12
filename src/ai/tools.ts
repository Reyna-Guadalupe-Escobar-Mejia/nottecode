import { Behavior, type FunctionCall, type FunctionDeclaration } from '@google/genai';
import { coverPoints, strokeBounds, type Bounds } from '../board/geometry';
import type { BoardModel } from '../board/model';
import { LASER_COLOR } from '../board/render';
import type { Glyph } from '../board/types';
import type { Block } from './blocks';
import type { Painter, P, Pen } from './painter';
import { missingChars, writeFormula, writeText, type Written } from './writing';

/**
 * Funciones que la IA puede llamar para dibujar en la pizarra.
 *
 * Para señalar lo que escribió la persona usa los números de bloque que ve en la imagen (precisos).
 * Para dibujar en zonas vacías usa coordenadas de la imagen más reciente: de 0 a 1000, en orden [y, x]
 * (la convención nativa de Gemini). La app las convierte a la pizarra.
 */

const COLORS: Record<string, string> = {
  rojo: '#d33a2f',
  azul: '#2f5bd3',
  verde: '#1f9d55',
  naranja: '#f08c00',
  morado: '#8a3ffc',
  negro: '#1b1b1b',
};
const HIGHLIGHTS: Record<string, string> = {
  amarillo: '#ffe066',
  verde: '#b2f2bb',
  rosa: '#ffc9de',
  azul: '#a5d8ff',
};
const SIZES: Record<string, number> = { fino: 2.5, normal: 3.5, grueso: 6 };
const LASER_SIZE = 5;
/** Tamaño de letra en px de pantalla. */
const TEXT_SIZES: Record<string, number> = { 'pequeño': 26, normal: 34, grande: 46 };
const FORMULA_SIZES: Record<string, number> = { 'pequeño': 24, normal: 30, grande: 38 };

const ESTILOS = ['encerrar', 'subrayar', 'tachar', 'equis', 'recuadro', 'resaltar'] as const;
type Estilo = (typeof ESTILOS)[number];

const yx = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[y, x] de 0 a 1000' };
const color = {
  type: 'string',
  enum: Object.keys(COLORS),
  description: 'Color de la tinta. Rojo para errores, verde para lo correcto, azul para explicar. Por defecto rojo.',
};
const puntero = {
  type: 'boolean',
  description:
    'true = trazo temporal de puntero láser, que se borra solo a los pocos segundos. Úsalo solo para recalcar ' +
    'algo que ya marcaste o dibujaste antes. Para explicar algo nuevo, deja false (trazo de tinta).',
};
const bloques = {
  type: 'array',
  items: { type: 'integer' },
  minItems: 1,
  description:
    'Números de los bloques que quieres marcar (las etiquetas moradas de la imagen). Varios bloques se marcan ' +
    'juntos como uno solo, por ejemplo [4, 5, 6] para un renglón entero.',
};

/** Parámetros comunes de dónde y cómo escribir. */
function placement() {
  return {
    cerca_de_bloque: { type: 'integer', description: 'Número del bloque junto al que se escribe.' },
    lado: {
      type: 'string',
      enum: ['derecha', 'abajo', 'arriba', 'izquierda'],
      description: 'Lado del bloque donde se escribe. Por defecto derecha.',
    },
    posicion: { ...yx, description: 'Esquina superior izquierda donde escribir: [y, x] de 0 a 1000 (si no usas bloque).' },
    tamano: { type: 'string', enum: ['pequeño', 'normal', 'grande'], description: 'Por defecto normal.' },
    color: { ...color, description: 'Por defecto azul.' },
  };
}

export const DRAW_TOOLS: FunctionDeclaration[] = [
  {
    name: 'marcar',
    description:
      'Marca a mano alzada algo que la persona escribió: encerrarlo en un óvalo, subrayarlo, tacharlo, ponerle ' +
      'una equis, un recuadro (para el resultado final) o pasarle resaltador. Señálalo con los números de bloque ' +
      '(lo más preciso). Usa "caja" solo si no hay número de bloque para lo que quieres marcar.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        estilo: { type: 'string', enum: [...ESTILOS] },
        bloques,
        caja: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: 'Alternativa a bloques: [ymin, xmin, ymax, xmax] de 0 a 1000 en la imagen más reciente.',
        },
        color: {
          type: 'string',
          enum: [...new Set([...Object.keys(COLORS), ...Object.keys(HIGHLIGHTS)])],
          description:
            'Para resaltar: amarillo, verde, rosa o azul (por defecto amarillo). Para lo demás: rojo, azul, verde, ' +
            'naranja, morado o negro (por defecto rojo).',
        },
        puntero,
      },
      required: ['estilo'],
    },
  },
  {
    name: 'flecha',
    description:
      'Dibuja una flecha a mano, para señalar algo o unir dos partes. La punta puede ir hacia un bloque ' +
      '(hacia_bloque, lo más preciso) o a un punto (hasta).',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        hacia_bloque: { type: 'integer', description: 'Número del bloque al que apunta la flecha.' },
        desde: { ...yx, description: 'Donde empieza la flecha: [y, x] de 0 a 1000. Ponlo en una zona vacía.' },
        hasta: { ...yx, description: 'Donde queda la punta, si no usas hacia_bloque: [y, x] de 0 a 1000.' },
        color,
        puntero,
      },
    },
  },
  {
    name: 'dibujar',
    description:
      'El lápiz libre: dibuja uno o varios trazos a mano alzada (diagramas, ejes, vectores, curvas, figuras, ' +
      'signos, conexiones). Cada trazo es una lista de puntos que la app une suavemente; usa más puntos para ' +
      'curvas. La app añade el temblor y la presión de una mano, no hace falta que lo imites.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        trazos: {
          type: 'array',
          description: 'Lista de trazos. Cada trazo es una lista de puntos [y, x] de 0 a 1000, en el orden en que se dibujan.',
          items: { type: 'array', items: yx, minItems: 1 },
        },
        color,
        grosor: { type: 'string', enum: Object.keys(SIZES), description: 'Por defecto normal.' },
        puntero,
      },
      required: ['trazos'],
    },
  },
  {
    name: 'escribir',
    description:
      'Escribe texto corto con letra manuscrita (una etiqueta, una nota, una palabra clave). Para cualquier ' +
      'cosa matemática (símbolos, letras griegas, exponentes, fracciones) usa escribir_formula. ' +
      'Ubícalo junto a un bloque (cerca_de_bloque + lado), en una posición, o déjalo vacío y la app busca ' +
      'un espacio libre debajo de lo escrito.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Texto corto (máx. ~40 caracteres por renglón). \\n para otro renglón.' },
        ...placement(),
      },
      required: ['texto'],
    },
  },
  {
    name: 'escribir_formula',
    description:
      'Escribe una fórmula o expresión matemática bien formada (LaTeX): fracciones, raíces, exponentes, ' +
      'integrales, letras griegas, vectores, unidades. Ubícala junto a un bloque, en una posición, o deja ' +
      'que la app busque un espacio libre.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        latex: { type: 'string', description: 'La fórmula en LaTeX, sin $ (por ejemplo: \\frac{a}{b} = \\sqrt{x^2+1}).' },
        ...placement(),
      },
      required: ['latex'],
    },
  },
  {
    name: 'borrar_mis_marcas',
    description: 'Borra todo lo que tú (la IA) dibujaste en la pizarra. No toca lo que escribió la persona.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: { type: 'object', properties: {} },
  },
];

export class DrawTools {
  /** Lugares ya ocupados por textos que todavía se están escribiendo. */
  private reserved: { b: Bounds; until: number }[] = [];

  constructor(
    private painter: Painter,
    private model: BoardModel,
    /** Zona de la pizarra que mostraba la imagen más reciente que vio la IA. */
    private area: () => Bounds,
    /** Bloques numerados de esa imagen. */
    private blocks: () => Block[],
  ) {}

  /** Ejecuta una llamada de la IA. Devuelve lo que se le responde. */
  async run(call: FunctionCall): Promise<Record<string, unknown>> {
    const id = call.id ?? crypto.randomUUID();
    const a = (call.args ?? {}) as Record<string, any>;
    const laser = a.puntero === true;
    try {
      switch (call.name) {
        case 'escribir': {
          const text = String(a.texto ?? '').trim();
          if (!text) throw new Error('El texto está vacío.');
          const missing = await missingChars(text);
          if (missing.length > 0) {
            throw new Error(`La letra manuscrita no tiene ${missing.join(' ')}: escríbelo con escribir_formula.`);
          }
          const size = this.painter.px(TEXT_SIZES[a.tamano] ?? TEXT_SIZES.normal);
          const w = await writeText(text, size);
          this.place(id, w, a, Math.min(3000, Math.max(400, text.length * 75)));
          return { output: 'Texto escrito.' };
        }
        case 'escribir_formula': {
          const tex = String(a.latex ?? '').trim().replace(/^\$+|\$+$/g, '');
          if (!tex) throw new Error('La fórmula está vacía.');
          const size = this.painter.px(FORMULA_SIZES[a.tamano] ?? FORMULA_SIZES.normal);
          const w = await writeFormula(tex, size);
          this.place(id, w, a, Math.min(3000, Math.max(600, tex.length * 45)));
          return { output: 'Fórmula escrita.' };
        }
        case 'marcar':
          return this.mark(id, a, laser);
        case 'flecha':
          return this.arrow(id, a, laser);
        case 'dibujar': {
          const trazos = (Array.isArray(a.trazos) ? a.trazos : []).filter(Array.isArray) as unknown[][];
          if (trazos.length === 0) throw new Error('No mandaste trazos.');
          const pen = this.pen(a.color, laser, SIZES[a.grosor] ?? SIZES.normal);
          trazos.forEach((t, i) => {
            const pts = t.map((p) => this.point(p));
            // Un solo punto: un puntito.
            if (pts.length === 1) pts.push([pts[0][0] + this.painter.px(1), pts[0][1] + this.painter.px(1)]);
            this.painter.stroke(id, pts, pen, { first: i === 0 });
          });
          return { output: `Dibujados ${trazos.length} trazos.` };
        }
        case 'borrar_mis_marcas': {
          this.painter.cancel();
          const mine = this.model.strokes.filter((s) => s.author === 'ai');
          this.model.remove(mine);
          return { output: mine.length > 0 ? 'Tus marcas se borraron.' : 'No había marcas tuyas.' };
        }
        default:
          return { error: `No existe la función ${call.name}.` };
      }
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  private mark(id: string, a: Record<string, any>, laser: boolean): Record<string, unknown> {
    const b = Array.isArray(a.bloques) && a.bloques.length > 0 ? this.blockBounds(a.bloques) : this.boxBounds(a.caja);
    const estilo = a.estilo as Estilo;
    const pen = this.pen(a.color, laser);
    const p = this.painter;
    switch (estilo) {
      case 'encerrar': p.ellipse(id, b, pen); break;
      case 'subrayar': p.underline(id, b, pen); break;
      case 'tachar': p.strike(id, b, pen); break;
      case 'equis': p.cross(id, b, pen); break;
      case 'recuadro': p.box(id, b, pen); break;
      case 'resaltar':
        // Con puntero no hay resaltador: se encierra.
        if (laser) p.ellipse(id, b, pen);
        else p.highlight(id, b, { color: HIGHLIGHTS[a.color ?? ''] ?? HIGHLIGHTS.amarillo, size: 0 });
        break;
      default:
        throw new Error(`Estilo desconocido: ${estilo}. Usa ${ESTILOS.join(', ')}.`);
    }
    return { output: 'Marca hecha.' };
  }

  private arrow(id: string, a: Record<string, any>, laser: boolean): Record<string, unknown> {
    const pen = this.pen(a.color, laser);
    if (typeof a.hacia_bloque === 'number') {
      const b = this.blockBounds([a.hacia_bloque]);
      const pad = this.painter.px(8);
      // Sin punto de partida: desde abajo a la izquierda del bloque.
      const from: P = a.desde ? this.point(a.desde) : [b.minX - this.painter.px(90), b.maxY + this.painter.px(70)];
      // La punta queda en el borde del bloque más cercano al inicio, sin tocar la escritura.
      const to: P = [
        Math.min(Math.max(from[0], b.minX - pad), b.maxX + pad),
        Math.min(Math.max(from[1], b.minY - pad), b.maxY + pad),
      ];
      this.painter.arrow(id, from, to, pen);
      return { output: 'Flecha dibujada.' };
    }
    if (!a.desde || !a.hasta) throw new Error('Indica hacia_bloque, o bien desde y hasta.');
    this.painter.arrow(id, this.point(a.desde), this.point(a.hasta), pen);
    return { output: 'Flecha dibujada.' };
  }

  /** Ubica un texto o fórmula, sin tapar nada, y lo manda a escribir. */
  private place(id: string, w: Written, a: Record<string, any>, ms: number): void {
    const px = (n: number) => this.painter.px(n);
    // Separación suficiente para no chocar con un óvalo que la IA haya hecho alrededor del bloque.
    const gap = px(26);
    let want: P;
    if (typeof a.cerca_de_bloque === 'number') {
      const b = this.blockBounds([a.cerca_de_bloque]);
      const cy = (b.minY + b.maxY) / 2;
      switch (a.lado) {
        case 'abajo': want = [b.minX, b.maxY + gap]; break;
        case 'arriba': want = [b.minX, b.minY - gap - w.h]; break;
        case 'izquierda': want = [b.minX - gap - w.w, cy - w.h / 2]; break;
        default: want = [b.maxX + gap, cy - w.h / 2];
      }
    } else if (a.posicion) {
      want = this.point(a.posicion);
    } else {
      // Sin indicación: debajo de lo que escribió la persona.
      const content = this.userContent();
      const safe = this.safeArea();
      want = content ? [content.minX, content.maxY + px(24)] : [safe.minX + px(40), safe.minY + px(20)];
    }
    const [x, y] = this.freeSpot(want, w.w, w.h);
    const bounds = { minX: x, minY: y, maxX: x + w.w, maxY: y + w.h };
    this.reserved.push({ b: bounds, until: Date.now() + 20000 });
    const glyphs: Glyph[] = w.glyphs.map((g) => {
      const m = g.m ?? [1, 0, 0, 1, 0, 0];
      return { d: g.d, m: [m[0], m[1], m[2], m[3], m[4] + x, m[5] + y] };
    });
    this.painter.write(id, {
      id: crypto.randomUUID(),
      seq: 0,
      tool: 'pen',
      color: COLORS[a.color ?? ''] ?? COLORS.azul,
      size: px(1),
      points: coverPoints(bounds, Math.max(px(6), Math.min(w.h, w.w) / 3)),
      realPressure: false,
      author: 'ai',
      createdAt: Date.now(),
      glyphs,
    }, ms);
  }

  /** Zona visible donde se puede escribir (sin la barra de arriba ni la de la llamada). */
  private safeArea(): Bounds {
    const r = this.area();
    const px = (n: number) => this.painter.px(n);
    return { minX: r.minX + px(16), minY: r.minY + px(72), maxX: r.maxX - px(16), maxY: r.maxY - px(90) };
  }

  /** Límites de todo lo que escribió la persona en la zona visible. */
  private userContent(): Bounds | null {
    const r = this.area();
    let out: Bounds | null = null;
    for (const s of this.model.strokes) {
      if (s.author === 'ai') continue;
      const b = strokeBounds(s);
      if (b.maxX < r.minX || b.minX > r.maxX || b.maxY < r.minY || b.minY > r.maxY) continue;
      out = out
        ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
        : { ...b };
    }
    return out;
  }

  /** El lugar libre más cercano a "want" (esquina superior izquierda) donde cabe un rectángulo w×h. */
  private freeSpot(want: P, w: number, h: number): P {
    const px = (n: number) => this.painter.px(n);
    const safe = this.safeArea();
    const margin = px(8);
    const now = Date.now();
    this.reserved = this.reserved.filter((r) => r.until > now);
    const obstacles: Bounds[] = [
      ...this.model.strokes.map((s) => strokeBounds(s)).filter((b) => b.maxX >= safe.minX && b.minX <= safe.maxX && b.maxY >= safe.minY && b.minY <= safe.maxY),
      ...this.reserved.map((r) => r.b),
    ];
    const free = (x: number, y: number) =>
      obstacles.every((o) => x + w + margin <= o.minX || x - margin >= o.maxX || y + h + margin <= o.minY || y - margin >= o.maxY);
    const inside = (x: number, y: number) => x >= safe.minX && y >= safe.minY && x + w <= safe.maxX && y + h <= safe.maxY;
    if (inside(want[0], want[1]) && free(want[0], want[1])) return want;
    const step = px(14);
    let best: P | null = null;
    let bestD = Infinity;
    for (let y = safe.minY; y + h <= safe.maxY; y += step) {
      for (let x = safe.minX; x + w <= safe.maxX; x += step) {
        const d = Math.hypot(x - want[0], (y - want[1]) * 1.3); // un poco más caro moverse en vertical
        if (d < bestD && free(x, y)) {
          bestD = d;
          best = [x, y];
        }
      }
    }
    return best ?? want;
  }

  /** Unión de los bloques pedidos. */
  private blockBounds(ids: unknown[]): Bounds {
    const all = this.blocks();
    let out: Bounds | null = null;
    const missing: unknown[] = [];
    for (const n of ids) {
      const blk = all.find((x) => x.id === n);
      if (!blk) {
        missing.push(n);
        continue;
      }
      const b = blk.b;
      out = out
        ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
        : { ...b };
    }
    if (!out) throw new Error(`No hay bloques con esos números (${missing.join(', ')}). Mira las etiquetas de la imagen más reciente.`);
    return out;
  }

  private boxBounds(caja: unknown): Bounds {
    if (!Array.isArray(caja) || caja.length !== 4 || caja.some((n) => typeof n !== 'number')) {
      throw new Error('Indica los bloques, o una caja [ymin, xmin, ymax, xmax] de 0 a 1000.');
    }
    const [y0, x0, y1, x1] = caja as number[];
    const [ax, ay] = this.point([Math.min(y0, y1), Math.min(x0, x1)]);
    const [bx, by] = this.point([Math.max(y0, y1), Math.max(x0, x1)]);
    return this.snap({ minX: ax, minY: ay, maxX: bx, maxY: by });
  }

  /** [y, x] normalizado (0–1000) → punto de la pizarra. */
  private point(v: unknown): P {
    if (!Array.isArray(v) || v.length < 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number') {
      throw new Error('Cada punto debe ser [y, x] de 0 a 1000.');
    }
    const r = this.area();
    const clamp = (n: number) => Math.min(1000, Math.max(0, n));
    return [r.minX + (clamp(v[1]) / 1000) * (r.maxX - r.minX), r.minY + (clamp(v[0]) / 1000) * (r.maxY - r.minY)];
  }

  private pen(name: string | undefined, laser: boolean, size = SIZES.normal): Pen {
    if (laser) return { color: LASER_COLOR, size: LASER_SIZE, tool: 'laser' };
    return { color: COLORS[name ?? ''] ?? COLORS.rojo, size };
  }

  /**
   * Ajusta la caja a la escritura de la persona que está (casi toda) dentro de ella,
   * así la marca queda justo alrededor aunque la IA haya calculado la caja un poco corrida.
   */
  private snap(box: Bounds): Bounds {
    const w = box.maxX - box.minX, h = box.maxY - box.minY;
    const loose = { minX: box.minX - w * 0.1, minY: box.minY - h * 0.15, maxX: box.maxX + w * 0.1, maxY: box.maxY + h * 0.15 };
    let out: Bounds | null = null;
    for (const s of this.model.strokes) {
      if (s.author === 'ai') continue;
      const sb = strokeBounds(s);
      const area = Math.max(1, (sb.maxX - sb.minX) * (sb.maxY - sb.minY));
      const ix = Math.max(0, Math.min(sb.maxX, loose.maxX) - Math.max(sb.minX, loose.minX));
      const iy = Math.max(0, Math.min(sb.maxY, loose.maxY) - Math.max(sb.minY, loose.minY));
      if ((ix * iy) / area < 0.6) continue;
      const pad = s.size / 2;
      const t = { minX: sb.minX + pad, minY: sb.minY + pad, maxX: sb.maxX - pad, maxY: sb.maxY - pad };
      out = out
        ? { minX: Math.min(out.minX, t.minX), minY: Math.min(out.minY, t.minY), maxX: Math.max(out.maxX, t.maxX), maxY: Math.max(out.maxY, t.maxY) }
        : t;
    }
    return out ?? box;
  }
}
