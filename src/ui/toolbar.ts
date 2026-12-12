import type { BoardModel } from '../board/model';
import type { Background, Renderer } from '../board/render';
import type { Tool } from '../board/types';
import type { Viewport } from '../board/viewport';
import { HIGHLIGHTER_COLORS, PEN_COLORS, type ToolState } from '../state';
import { icons } from './icons';

const BACKGROUNDS: Background[] = ['cuadricula', 'rayas', 'liso'];
const BG_LABEL: Record<Background, string> = { cuadricula: 'Cuadrícula', rayas: 'Rayas', liso: 'Liso' };
const TOOL_LABEL: Record<Tool, string> = { pen: 'Lápiz', highlighter: 'Resaltador', eraser: 'Borrador' };
const DOT = [6, 10, 15];

interface Deps {
  tools: ToolState;
  model: BoardModel;
  viewport: Viewport;
  renderer: Renderer;
  onViewChange: () => void;
}

/** Barra flotante con las herramientas. */
export class Toolbar {
  private el: HTMLElement;

  constructor(container: HTMLElement, private d: Deps) {
    this.el = container;
    this.el.className = 'toolbar';
    this.el.innerHTML = `
      <div class="group">
        <button data-action="undo" title="Deshacer (toque con 2 dedos)">${icons.undo}</button>
        <button data-action="redo" title="Rehacer (toque con 3 dedos)">${icons.redo}</button>
      </div>
      <div class="group">
        ${(['pen', 'highlighter', 'eraser'] as Tool[])
          .map((t) => `<button data-tool="${t}" title="${TOOL_LABEL[t]}">${icons[t]}</button>`)
          .join('')}
      </div>
      <div class="group colors"></div>
      <div class="group sizes">
        ${DOT.map((px, i) => `<button data-size="${i}" title="Grosor ${i + 1}"><span class="dot" style="width:${px}px;height:${px}px"></span></button>`).join('')}
      </div>
      <div class="group">
        <button data-action="bg"></button>
        <button data-action="zoom" class="zoom" title="Volver al 100 %"></button>
        <button data-action="clear" title="Borrar todo">${icons.trash}</button>
      </div>`;

    // Safari en iPad a veces no genera "click" con el Apple Pencil (la punta se mueve
    // un poquito al tocar). Por eso los botones se activan al levantar el lápiz/dedo/mouse.
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); // que tocar la barra nunca dibuje ni mueva la pizarra
      this.pressed = (e.target as HTMLElement).closest('button');
    });
    this.el.addEventListener('pointerup', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (btn && btn === this.pressed && !btn.disabled) this.activate(btn);
      this.pressed = null;
    });
    this.el.addEventListener('pointercancel', () => (this.pressed = null));
    // Teclado (Enter/Espacio): el navegador manda un click sin puntero (detail = 0).
    this.el.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (btn && e.detail === 0) this.activate(btn);
    });

    d.tools.onChange(() => this.update());
    d.model.onChange(() => this.update());
    this.update();
  }

  private pressed: HTMLButtonElement | null = null;

  private activate(btn: HTMLButtonElement): void {
    const { tools, model, viewport, renderer } = this.d;

    if (btn.dataset.tool) tools.setTool(btn.dataset.tool as Tool);
    else if (btn.dataset.color) tools.setColor(btn.dataset.color);
    else if (btn.dataset.size) tools.setSize(Number(btn.dataset.size));
    else
      switch (btn.dataset.action) {
        case 'undo':
          model.undo();
          break;
        case 'redo':
          model.redo();
          break;
        case 'bg': {
          const i = BACKGROUNDS.indexOf(renderer.background);
          renderer.background = BACKGROUNDS[(i + 1) % BACKGROUNDS.length];
          renderer.invalidate();
          this.update();
          break;
        }
        case 'zoom':
          viewport.resetZoom(renderer.width, renderer.height);
          this.d.onViewChange();
          break;
        case 'clear':
          if (model.strokes.length > 0 && confirm('¿Borrar toda la pizarra? (Puedes deshacerlo)')) model.clear();
          break;
      }
  };

  update(): void {
    const { tools, model, renderer } = this.d;

    this.el.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.tool === tools.tool));
    });

    const colors = this.el.querySelector<HTMLElement>('.colors')!;
    if (tools.tool === 'eraser') {
      colors.hidden = true;
    } else {
      colors.hidden = false;
      const list = tools.tool === 'pen' ? PEN_COLORS : HIGHLIGHTER_COLORS;
      colors.innerHTML = list
        .map(
          (c) =>
            `<button data-color="${c}" aria-pressed="${c === tools.color}" title="Color"><span class="swatch" style="background:${c}"></span></button>`,
        )
        .join('');
    }

    const dotColor = tools.tool === 'eraser' ? '#8a8a8a' : tools.color;
    this.el.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.size) === tools.sizeIndex[tools.tool]));
      b.querySelector<HTMLElement>('.dot')!.style.background = dotColor;
    });

    this.btn('undo').disabled = !model.canUndo;
    this.btn('redo').disabled = !model.canRedo;
    const bg = this.btn('bg');
    bg.innerHTML = icons[renderer.background];
    bg.title = `Fondo: ${BG_LABEL[renderer.background]}`;
    this.updateZoom();
  }

  updateZoom(): void {
    this.btn('zoom').textContent = `${Math.round(this.d.viewport.scale * 100)}%`;
  }

  private btn(action: string): HTMLButtonElement {
    return this.el.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
  }
}
