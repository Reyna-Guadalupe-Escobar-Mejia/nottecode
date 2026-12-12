import { Behavior, type FunctionCall, type FunctionDeclaration } from '@google/genai';
import { strokeBounds, type Bounds } from '../board/geometry';
import type { BoardModel } from '../board/model';
import { LASER_COLOR } from '../board/render';
import type { Block } from './blocks';
import type { Painter, P, Pen } from './painter';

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
    name: 'borrar_mis_marcas',
    description: 'Borra todo lo que tú (la IA) dibujaste en la pizarra. No toca lo que escribió la persona.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: { type: 'object', properties: {} },
  },
];

export class DrawTools {
  constructor(
    private painter: Painter,
    private model: BoardModel,
    /** Zona de la pizarra que mostraba la imagen más reciente que vio la IA. */
    private area: () => Bounds,
    /** Bloques numerados de esa imagen. */
    private blocks: () => Block[],
  ) {}

  /** Ejecuta una llamada de la IA. Devuelve lo que se le responde. */
  run(call: FunctionCall): Record<string, unknown> {
    const id = call.id ?? crypto.randomUUID();
    const a = (call.args ?? {}) as Record<string, any>;
    const laser = a.puntero === true;
    try {
      switch (call.name) {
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
