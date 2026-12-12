import { LASER_COLOR } from './board/render';
import type { Tool } from './board/types';

export const PEN_COLORS = ['#1b1b1b', '#2f5bd3', '#d33a2f', '#1f9d55', '#8a3ffc', '#f08c00'];
export const HIGHLIGHTER_COLORS = ['#ffe066', '#b2f2bb', '#ffc9de', '#a5d8ff'];

/** Grosores en píxeles de pantalla (para el borrador: radio). El puntero tiene uno solo. */
export const SIZES: Record<Tool, number[]> = {
  pen: [2.5, 4, 7],
  highlighter: [14, 24, 36],
  eraser: [10, 20, 40],
  laser: [5, 5, 5],
};

/** Herramienta, color y grosor elegidos. Cada herramienta recuerda los suyos. */
export class ToolState {
  tool: Tool = 'pen';
  readonly colors = { pen: PEN_COLORS[0], highlighter: HIGHLIGHTER_COLORS[0] };
  readonly sizeIndex: Record<Tool, number> = { pen: 1, highlighter: 1, eraser: 1, laser: 0 };
  private listeners = new Set<() => void>();

  get size(): number {
    return SIZES[this.tool][this.sizeIndex[this.tool]];
  }

  get color(): string {
    if (this.tool === 'eraser') return '#000';
    if (this.tool === 'laser') return LASER_COLOR;
    return this.colors[this.tool];
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.emit();
  }

  setColor(color: string): void {
    if (this.tool === 'eraser' || this.tool === 'laser') return;
    this.colors[this.tool] = color;
    this.emit();
  }

  setSize(index: number): void {
    this.sizeIndex[this.tool] = index;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
