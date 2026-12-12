/** Herramientas de la pizarra. */
export type Tool = 'pen' | 'highlighter' | 'eraser' | 'laser';

/** Punto de un trazo en coordenadas de la pizarra: [x, y, presión 0–1]. */
export type Point = [x: number, y: number, pressure: number];

/** Un trazo guardado en la pizarra. */
export interface Stroke {
  id: string;
  /** Orden de dibujo (los mayores van encima). */
  seq: number;
  /** 'laser' = puntero: nunca se guarda, se borra solo a los pocos segundos. */
  tool: 'pen' | 'highlighter' | 'laser';
  color: string;
  /** Grosor en unidades de la pizarra. */
  size: number;
  points: Point[];
  /** true si la presión es real (Apple Pencil); false si se simula (mouse). */
  realPressure: boolean;
  /** Quién lo dibujó. La IA dibujará en su propia "capa". */
  author: 'user' | 'ai';
  /** Momento en que se empezó (ms). Servirá para agrupar trazos en "pasos". */
  createdAt: number;
  /**
   * Texto o fórmula escrita por la IA: figuras rellenas (contornos de letras) en lugar de un trazo.
   * Si existe, "points" solo sirve para el borrador y los límites (una rejilla que cubre el texto).
   */
  glyphs?: Glyph[];
}

/** Contorno en formato SVG ("d"), con una transformación opcional [a, b, c, d, e, f]. */
export interface Glyph {
  d: string;
  m?: [number, number, number, number, number, number];
}
