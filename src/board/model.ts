import type { Stroke } from './types';

/** Una operación que se puede deshacer. */
interface Op {
  kind: 'add' | 'remove';
  strokes: Stroke[];
}

/** Guarda los trazos de la pizarra y el historial para deshacer/rehacer. */
export class BoardModel {
  private list: Stroke[] = [];
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];
  private listeners = new Set<() => void>();
  private seqCounter = 0;

  get strokes(): readonly Stroke[] {
    return this.list;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  nextSeq(): number {
    return ++this.seqCounter;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  add(stroke: Stroke): void {
    this.commit({ kind: 'add', strokes: [stroke] });
  }

  remove(strokes: Stroke[]): void {
    if (strokes.length > 0) this.commit({ kind: 'remove', strokes });
  }

  /** Reemplaza todo el contenido (al abrir otra pizarra). Reinicia el historial. */
  load(strokes: Stroke[]): void {
    this.list = [...strokes].sort((a, b) => a.seq - b.seq);
    this.undoStack = [];
    this.redoStack = [];
    this.seqCounter = this.list.reduce((m, s) => Math.max(m, s.seq), 0);
    this.emit();
  }

  /** Borra todo (se puede deshacer). */
  clear(): void {
    this.remove([...this.list]);
  }

  undo(): void {
    const op = this.undoStack.pop();
    if (!op) return;
    this.run(op, true);
    this.redoStack.push(op);
    this.emit();
  }

  redo(): void {
    const op = this.redoStack.pop();
    if (!op) return;
    this.run(op, false);
    this.undoStack.push(op);
    this.emit();
  }

  private commit(op: Op): void {
    this.run(op, false);
    this.undoStack.push(op);
    this.redoStack.length = 0;
    this.emit();
  }

  private run(op: Op, inverse: boolean): void {
    const adding = (op.kind === 'add') !== inverse;
    if (adding) {
      const last = this.list[this.list.length - 1];
      this.list.push(...op.strokes);
      // Al deshacer un borrado, los trazos vuelven a su lugar en el orden original.
      if (last && op.strokes.some((s) => s.seq < last.seq)) {
        this.list.sort((a, b) => a.seq - b.seq);
      }
    } else {
      const ids = new Set(op.strokes.map((s) => s.id));
      this.list = this.list.filter((s) => !ids.has(s.id));
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
