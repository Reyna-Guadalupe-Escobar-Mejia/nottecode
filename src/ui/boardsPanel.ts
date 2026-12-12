import { listBoards, type BoardMeta } from '../storage/db';
import type { BoardSession } from '../storage/session';
import { icons } from './icons';
import { onTap } from './tap';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function when(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round(
    (new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000,
  );
  if (days === 0) return `Hoy, ${time}`;
  if (days === 1) return `Ayer, ${time}`;
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Ventana con la lista de pizarras guardadas. */
export class BoardsPanel {
  private el: HTMLElement;

  constructor(private session: BoardSession) {
    this.el = document.createElement('div');
    this.el.className = 'backdrop';
    this.el.hidden = true;
    document.body.append(this.el);

    onTap(this.el, '[data-tap]', (t) => void this.handle(t));
    // Tocar fuera de la ventana la cierra.
    this.el.addEventListener('pointerup', (e) => {
      if (e.target === this.el) this.hide();
    });
  }

  async show(): Promise<void> {
    await this.session.flush(); // para que la miniatura de la actual esté al día
    this.render(await listBoards());
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  private render(list: BoardMeta[]): void {
    const current = this.session.meta?.id;
    this.el.innerHTML = `
      <div class="sheet" role="dialog" aria-label="Mis pizarras">
        <header>
          <h2>Mis pizarras</h2>
          <button class="primary" data-tap="new">${icons.plus}<span>Nueva</span></button>
          <button data-tap="close" title="Cerrar">${icons.close}</button>
        </header>
        <div class="cards scrollable">
          ${list
            .map(
              (b) => `
            <div class="card${b.id === current ? ' current' : ''}" data-tap="open" data-id="${b.id}">
              <div class="thumb">${b.thumb ? `<img src="${b.thumb}" alt="">` : '<span>Vacía</span>'}</div>
              <div class="info">
                <div class="text">
                  <div class="name">${escapeHtml(b.name)}</div>
                  <div class="date">${when(b.updatedAt)}</div>
                </div>
                <button data-tap="rename" data-id="${b.id}" title="Cambiar nombre">${icons.rename}</button>
                <button data-tap="delete" data-id="${b.id}" title="Borrar">${icons.trash}</button>
              </div>
            </div>`,
            )
            .join('')}
        </div>
      </div>`;
  }

  private async handle(t: HTMLElement): Promise<void> {
    const id = t.dataset.id!;
    switch (t.dataset.tap) {
      case 'close':
        this.hide();
        break;
      case 'new':
        this.hide();
        await this.session.create();
        break;
      case 'open':
        this.hide();
        if (id !== this.session.meta?.id) await this.session.open(id);
        break;
      case 'rename': {
        const card = t.closest('.card')!;
        const old = card.querySelector('.name')!.textContent ?? '';
        const name = prompt('Nombre de la pizarra:', old)?.trim();
        if (name) {
          await this.session.rename(id, name);
          this.render(await listBoards());
        }
        break;
      }
      case 'delete': {
        const name = t.closest('.card')!.querySelector('.name')!.textContent;
        if (confirm(`¿Borrar "${name}"? Esto no se puede deshacer.`)) {
          await this.session.remove(id);
          this.render(await listBoards());
        }
        break;
      }
    }
  }
}
