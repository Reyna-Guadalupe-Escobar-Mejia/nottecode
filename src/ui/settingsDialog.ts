import { loadSettings, saveSettings, VOICES, type AiSettings } from '../ai/settings';
import { icons } from './icons';
import { onTap } from './tap';

/** Ventana de ajustes de la IA (clave de Gemini, modelo y voz). */
export class SettingsDialog {
  private el: HTMLElement;
  private onSaved: ((s: AiSettings) => void) | null = null;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'backdrop';
    this.el.hidden = true;
    document.body.append(this.el);
    onTap(this.el, '[data-tap]', (t) => this.handle(t.dataset.tap!));
  }

  /** Abre la ventana. Si se guarda, llama a onSaved con los ajustes nuevos. */
  show(message = '', onSaved: ((s: AiSettings) => void) | null = null): void {
    this.onSaved = onSaved;
    const s = loadSettings();
    this.el.innerHTML = `
      <div class="sheet narrow" role="dialog" aria-label="Ajustes de la IA">
        <header>
          <h2>Ajustes de la IA</h2>
          <button data-tap="close" title="Cerrar">${icons.close}</button>
        </header>
        <div class="form scrollable">
          ${message ? `<p class="notice">${message}</p>` : ''}
          <label>
            <span>Clave de Gemini (API key)</span>
            <input name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"
                   placeholder="Pega aquí tu clave" value="${escapeAttr(s.apiKey)}">
            <small>Se guarda solo en este dispositivo. Consíguela gratis en
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</small>
          </label>
          <label>
            <span>Voz</span>
            <select name="voice">
              ${VOICES.map((v) => `<option ${v === s.voice ? 'selected' : ''}>${v}</option>`).join('')}
            </select>
          </label>
          <label class="check">
            <input name="headphones" type="checkbox" ${s.headphones ? 'checked' : ''}>
            <span>Uso audífonos</span>
            <small>Con audífonos puedes interrumpir a la IA hablando.
              Sin audífonos (altavoz), el micrófono se pausa mientras la IA habla para que no se escuche
              a sí misma; para interrumpirla toca ✋.</small>
          </label>
          <label>
            <span>Modelo</span>
            <input name="model" autocomplete="off" autocapitalize="off" spellcheck="false" value="${escapeAttr(s.model)}">
            <small>Déjalo así salvo que Google cambie el nombre del modelo de voz en tiempo real.</small>
          </label>
        </div>
        <footer>
          <button data-tap="close">Cancelar</button>
          <button class="primary" data-tap="save">Guardar</button>
        </footer>
      </div>`;
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  private handle(action: string): void {
    if (action === 'close') {
      this.hide();
      return;
    }
    const get = (name: string) => this.el.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value.trim();
    const s: AiSettings = {
      ...loadSettings(),
      apiKey: get('apiKey'),
      voice: get('voice'),
      model: get('model'),
      headphones: this.el.querySelector<HTMLInputElement>('[name="headphones"]')!.checked,
    };
    saveSettings(s);
    this.hide();
    this.onSaved?.(s);
  }
}

function escapeAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
