import type { BoardModel } from '../board/model';
import { contentBounds, renderImage, type Renderer } from '../board/render';
import type { Viewport } from '../board/viewport';
import { deleteBoard, getContent, getMeta, listBoards, saveBoard, saveMeta, type BoardMeta } from './db';

const LAST_KEY = 'nottecode:ultima';
const SAVE_DELAY = 800;

function defaultName(): string {
  return 'Pizarra ' + new Date().toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

/**
 * La pizarra abierta: la carga, la guarda sola mientras dibujas y
 * permite crear, abrir, renombrar y borrar pizarras.
 */
export class BoardSession {
  meta: BoardMeta | null = null;
  private loading = false;
  private contentDirty = false;
  private viewDirty = false;
  private timer = 0;
  private listeners = new Set<() => void>();

  constructor(
    private model: BoardModel,
    private viewport: Viewport,
    private renderer: Renderer,
  ) {
    model.onChange(() => {
      if (this.loading) return;
      this.contentDirty = true;
      this.schedule();
    });
    // Guardar enseguida si la app pasa a segundo plano o se cierra.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.flush();
    });
    window.addEventListener('pagehide', () => void this.flush());
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Abre la última pizarra usada (o crea la primera). */
  async start(): Promise<void> {
    // Pide al navegador no borrar los datos cuando falte espacio.
    void navigator.storage?.persist?.();
    const list = await listBoards();
    const last = localStorage.getItem(LAST_KEY);
    const target = list.find((b) => b.id === last) ?? list[0];
    if (target) await this.open(target.id);
    else await this.create();
  }

  /** La cámara o el fondo cambiaron: se guarda, pero no cuenta como "editado". */
  viewChanged(): void {
    if (this.loading) return;
    this.viewDirty = true;
    this.schedule();
  }

  async open(id: string): Promise<void> {
    await this.flush();
    const [meta, content] = await Promise.all([getMeta(id), getContent(id)]);
    if (!meta) return;
    this.loading = true;
    this.model.load(content?.strokes ?? []);
    if (content) {
      this.viewport.x = content.view.x;
      this.viewport.y = content.view.y;
      this.viewport.scale = content.view.scale;
      this.renderer.background = content.background;
    } else {
      this.viewport.x = this.viewport.y = 0;
      this.viewport.scale = 1;
    }
    this.loading = false;
    this.meta = meta;
    localStorage.setItem(LAST_KEY, id);
    this.renderer.invalidate();
    this.emit();
  }

  async create(): Promise<void> {
    await this.flush();
    const now = Date.now();
    const meta: BoardMeta = { id: crypto.randomUUID(), name: defaultName(), createdAt: now, updatedAt: now, thumb: null };
    await saveBoard(meta, {
      id: meta.id,
      strokes: [],
      background: this.renderer.background,
      view: { x: 0, y: 0, scale: 1 },
    });
    await this.open(meta.id);
  }

  async rename(id: string, name: string): Promise<void> {
    const meta = id === this.meta?.id ? this.meta : await getMeta(id);
    if (!meta) return;
    meta.name = name;
    await saveMeta(meta);
    this.emit();
  }

  async remove(id: string): Promise<void> {
    if (id === this.meta?.id) {
      clearTimeout(this.timer);
      this.contentDirty = this.viewDirty = false;
      this.meta = null;
    }
    await deleteBoard(id);
    if (!this.meta) {
      const list = await listBoards();
      if (list[0]) await this.open(list[0].id);
      else await this.create();
    }
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  /** Guarda ya los cambios pendientes. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    const meta = this.meta;
    if (!meta || (!this.contentDirty && !this.viewDirty)) return;
    if (this.contentDirty) {
      meta.updatedAt = Date.now();
      meta.thumb = this.thumbnail();
    }
    this.contentDirty = this.viewDirty = false;
    await saveBoard(meta, {
      id: meta.id,
      strokes: [...this.model.strokes],
      background: this.renderer.background,
      view: { x: this.viewport.x, y: this.viewport.y, scale: this.viewport.scale },
    });
  }

  private thumbnail(): string | null {
    const area = contentBounds(this.model.strokes);
    if (!area) return null;
    const ppu = Math.min(360 / (area.maxX - area.minX), 240 / (area.maxY - area.minY), 1);
    return renderImage(this.model.strokes, this.renderer.background, area, ppu).toDataURL('image/jpeg', 0.75);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
