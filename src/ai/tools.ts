import { Behavior, type FunctionCall, type FunctionDeclaration } from '@google/genai';
import { strokeBounds, type Bounds } from '../board/geometry';
import type { BoardModel } from '../board/model';
import type { Painter, P, Pen } from './painter';

/**
 * Funciones que la IA puede llamar para dibujar en la pizarra.
 *
 * Coordenadas: las de la imagen más reciente que vio, normalizadas de 0 a 1000 y en orden [y, x]
 * (la convención nativa de Gemini para cajas y puntos). La app las convierte a la pizarra.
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

const ESTILOS = ['encerrar', 'subrayar', 'tachar', 'equis', 'recuadro', 'resaltar'] as const;
type Estilo = (typeof ESTILOS)[number];

const yx = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[y, x] de 0 a 1000' };
const color = {
  type: 'string',
  enum: Object.keys(COLORS),
  description: 'Color de la tinta. Rojo para errores, verde para lo correcto, azul para explicar. Por defecto rojo.',
};

export const DRAW_TOOLS: FunctionDeclaration[] = [
  {
    name: 'marcar',
    description:
      'Marca a mano alzada algo que ya está escrito en la pizarra: encerrarlo en un óvalo, subrayarlo, tacharlo, ' +
      'ponerle una equis, un recuadro (para el resultado final) o pasarle resaltador. La app ajusta la marca a la ' +
      'escritura que haya dentro de la caja, así que basta una caja aproximada.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        estilo: { type: 'string', enum: [...ESTILOS] },
        caja: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: 'Caja de lo que quieres marcar: [ymin, xmin, ymax, xmax] de 0 a 1000 en la imagen más reciente.',
        },
        color: {
          type: 'string',
          enum: [...new Set([...Object.keys(COLORS), ...Object.keys(HIGHLIGHTS)])],
          description:
            'Para resaltar: amarillo, verde, rosa o azul (por defecto amarillo). Para lo demás: rojo, azul, verde, ' +
            'naranja, morado o negro (por defecto rojo).',
        },
      },
      required: ['estilo', 'caja'],
    },
  },
  {
    name: 'flecha',
    description: 'Dibuja una flecha a mano, por ejemplo para señalar algo o unir dos partes.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: { desde: yx, hasta: { ...yx, description: 'Donde queda la punta: [y, x] de 0 a 1000' }, color },
      required: ['desde', 'hasta'],
    },
  },
  {
    name: 'dibujar',
    description:
      'El lápiz libre: dibuja uno o varios trazos a mano alzada (diagramas, ejes, vectores, curvas, signos, ' +
      'conexiones). Cada trazo es una lista de puntos que la app une suavemente; usa más puntos para curvas. ' +
      'La app añade el temblor y la presión de una mano, no hace falta que lo imites.',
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
  ) {}

  /** Ejecuta una llamada de la IA. Devuelve lo que se le responde. */
  run(call: FunctionCall): Record<string, unknown> {
    const id = call.id ?? crypto.randomUUID();
    const a = (call.args ?? {}) as Record<string, any>;
    try {
      switch (call.name) {
        case 'marcar':
          return this.mark(id, a.estilo as Estilo, a.caja, a.color);
        case 'flecha':
          this.painter.arrow(id, this.point(a.desde), this.point(a.hasta), this.pen(a.color));
          return { output: 'Flecha dibujada.' };
        case 'dibujar': {
          const trazos = (a.trazos as unknown[]).filter(Array.isArray) as unknown[][];
          if (trazos.length === 0) throw new Error('No mandaste trazos.');
          const pen = this.pen(a.color, SIZES[a.grosor] ?? SIZES.normal);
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

  private mark(id: string, estilo: Estilo, caja: unknown, colorName?: string): Record<string, unknown> {
    if (!Array.isArray(caja) || caja.length !== 4 || caja.some((n) => typeof n !== 'number')) {
      throw new Error('La caja debe ser [ymin, xmin, ymax, xmax] de 0 a 1000.');
    }
    const [y0, x0, y1, x1] = caja as number[];
    const [ax, ay] = this.point([Math.min(y0, y1), Math.min(x0, x1)]);
    const [bx, by] = this.point([Math.max(y0, y1), Math.max(x0, x1)]);
    const b = this.snap({ minX: ax, minY: ay, maxX: bx, maxY: by });
    const p = this.painter;
    switch (estilo) {
      case 'encerrar': p.ellipse(id, b, this.pen(colorName)); break;
      case 'subrayar': p.underline(id, b, this.pen(colorName)); break;
      case 'tachar': p.strike(id, b, this.pen(colorName)); break;
      case 'equis': p.cross(id, b, this.pen(colorName)); break;
      case 'recuadro': p.box(id, b, this.pen(colorName)); break;
      case 'resaltar':
        p.highlight(id, b, { color: HIGHLIGHTS[colorName ?? ''] ?? HIGHLIGHTS.amarillo, size: 0 });
        break;
      default:
        throw new Error(`Estilo desconocido: ${estilo}. Usa ${ESTILOS.join(', ')}.`);
    }
    return { output: 'Marca hecha.' };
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

  private pen(name?: string, size = SIZES.normal): Pen {
    return { color: COLORS[name ?? ''] ?? COLORS.rojo, size };
  }

  /**
   * Ajusta la caja a la escritura de la persona que está (casi toda) dentro de ella,
   * así la marca queda justo alrededor aunque la IA haya calculado la caja un poco corrida.
   */
  private snap(box: Bounds): Bounds {
    const w = box.maxX - box.minX, h = box.maxY - box.minY;
    // Margen de tolerancia: la caja de la IA puede quedarse un poco corta.
    const loose = { minX: box.minX - w * 0.1, minY: box.minY - h * 0.15, maxX: box.maxX + w * 0.1, maxY: box.maxY + h * 0.15 };
    let out: Bounds | null = null;
    for (const s of this.model.strokes) {
      if (s.author === 'ai') continue;
      const sb = strokeBounds(s);
      const area = Math.max(1, (sb.maxX - sb.minX) * (sb.maxY - sb.minY));
      const ix = Math.max(0, Math.min(sb.maxX, loose.maxX) - Math.max(sb.minX, loose.minX));
      const iy = Math.max(0, Math.min(sb.maxY, loose.maxY) - Math.max(sb.minY, loose.minY));
      if ((ix * iy) / area < 0.6) continue;
      // Los bordes del trazo incluyen su grosor; se recortan para no agrandar la marca.
      const pad = s.size / 2;
      out = out
        ? {
            minX: Math.min(out.minX, sb.minX + pad),
            minY: Math.min(out.minY, sb.minY + pad),
            maxX: Math.max(out.maxX, sb.maxX - pad),
            maxY: Math.max(out.maxY, sb.maxY - pad),
          }
        : { minX: sb.minX + pad, minY: sb.minY + pad, maxX: sb.maxX - pad, maxY: sb.maxY - pad };
    }
    return out ?? box;
  }
}
