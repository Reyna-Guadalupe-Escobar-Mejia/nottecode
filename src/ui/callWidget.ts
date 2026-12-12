import type { CallState, LiveCall, Speakerish } from '../ai/call';
import type { BoardVision } from '../ai/vision';
import { loadSettings } from '../ai/settings';
import { icons } from './icons';
import type { SettingsDialog } from './settingsDialog';
import { onTap } from './tap';

const STATUS: Record<CallState, string> = {
  idle: '',
  connecting: 'Conectando…',
  listening: 'Te escucho',
  speaking: 'Hablando…',
};

/** Botón flotante de llamada, con subtítulos de lo que se dice. */
export class CallWidget {
  private el: HTMLElement;
  private lines: { who: Speakerish; text: string }[] = [];
  private raf = 0;

  constructor(
    private call: LiveCall,
    private settings: SettingsDialog,
    private vision: BoardVision,
    /** Marcas que dibujó la IA: si hay alguna y cómo borrarlas todas. */
    private aiMarks: { has: () => boolean; clear: () => void },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'call';
    this.el.innerHTML = `
      <div class="captions" hidden></div>
      <div class="call-bar">
        <span class="status"><i class="pulse"></i><span></span></span>
        <button data-c="clear-ai" title="Borrar las marcas de la IA" hidden>${icons.eraser}<span>Marcas IA</span></button>
        <button data-c="settings" title="Ajustes de la IA">${icons.settings}</button>
        <button data-c="interrupt" class="interrupt" title="Interrumpir a la IA para hablar" hidden>✋<span>Interrumpir</span></button>
        <button data-c="vision" title="La IA ve tu pizarra" hidden>${icons.eye}</button>
        <button data-c="mute" title="Silenciar micrófono" hidden>${icons.mic}</button>
        <button data-c="call" class="call-btn">${icons.phone}<span>Llamar</span></button>
      </div>`;
    document.body.append(this.el);

    onTap(this.el, '[data-c]', (b) => this.handle(b.dataset.c!));
    call.onState = (s) => this.render(s);
    call.onCaption = (who, text) => this.caption(who, text);
    call.onError = (msg) => this.showError(msg);
    this.render('idle');
  }

  private handle(action: string): void {
    switch (action) {
      case 'settings':
        this.settings.show();
        break;
      case 'mute':
        this.call.muted = !this.call.muted;
        this.render(this.call.state);
        break;
      case 'clear-ai':
        this.aiMarks.clear();
        break;
      case 'interrupt':
        this.call.interrupt();
        break;
      case 'vision':
        this.vision.enabled = !this.vision.enabled;
        if (this.vision.enabled) this.vision.sendNow();
        this.render(this.call.state);
        break;
      case 'call':
        if (this.call.state !== 'idle') {
          this.call.stop();
          return;
        }
        const s = loadSettings();
        if (!s.apiKey) {
          // Sin clave: pedirla. Al guardar, el usuario vuelve a tocar Llamar.
          this.settings.show('Para hablar con la IA necesitas tu clave de Gemini (es gratis).');
          return;
        }
        this.lines = [];
        void this.call.start(s);
        break;
    }
  }

  private render(state: CallState): void {
    const active = state !== 'idle';
    this.el.classList.toggle('active', active);
    this.el.dataset.state = state;
    this.el.querySelector('.status span')!.textContent = this.call.muted && active ? 'Micrófono apagado' : STATUS[state];

    const callBtn = this.el.querySelector<HTMLElement>('[data-c="call"]')!;
    callBtn.querySelector('span')!.textContent = active ? 'Colgar' : 'Llamar';
    callBtn.title = active ? 'Colgar' : 'Llamar a la IA';

    const mute = this.el.querySelector<HTMLButtonElement>('[data-c="mute"]')!;
    mute.hidden = !active;
    mute.innerHTML = this.call.muted ? icons.micOff : icons.mic;
    mute.setAttribute('aria-pressed', String(this.call.muted));

    // En modo altavoz el micrófono se pausa mientras la IA habla: para hablar, se toca ✋.
    this.el.querySelector<HTMLElement>('[data-c="interrupt"]')!.hidden = !(
      state === 'speaking' && this.call.speakerMode
    );

    const eye = this.el.querySelector<HTMLButtonElement>('[data-c="vision"]')!;
    eye.hidden = !active;
    eye.innerHTML = this.vision.enabled ? icons.eye : icons.eyeOff;
    eye.title = this.vision.enabled ? 'La IA ve tu pizarra (toca para ocultarla)' : 'La IA no ve tu pizarra (toca para mostrarla)';
    eye.setAttribute('aria-pressed', String(!this.vision.enabled));

    this.el.querySelector<HTMLElement>('[data-c="settings"]')!.hidden = active;
    this.refreshMarks();
    if (!active) this.el.querySelector<HTMLElement>('.captions')!.hidden = true;

    cancelAnimationFrame(this.raf);
    if (active) this.animate();
  }

  /** Muestra el botón de borrar marcas solo si la IA dibujó algo. */
  refreshMarks(): void {
    this.el.querySelector<HTMLElement>('[data-c="clear-ai"]')!.hidden = !this.aiMarks.has();
  }

  /** El punto de estado late con tu voz. */
  private animate = (): void => {
    const dot = this.el.querySelector<HTMLElement>('.pulse')!;
    const level = this.call.state === 'speaking' ? 0.5 : Math.min(1, this.call.micLevel * 3);
    dot.style.transform = `scale(${1 + level * 0.9})`;
    this.raf = requestAnimationFrame(this.animate);
  };

  private caption(who: Speakerish, text: string): void {
    const last = this.lines[this.lines.length - 1];
    if (last && last.who === who) last.text += text;
    else this.lines.push({ who, text: text.trimStart() });
    this.lines = this.lines.slice(-2);
    const box = this.el.querySelector<HTMLElement>('.captions')!;
    box.hidden = false;
    box.innerHTML = this.lines
      .map((l) => `<p class="${l.who}"><b>${l.who === 'tu' ? 'Tú' : 'IA'}:</b> ${escapeHtml(l.text)}</p>`)
      .join('');
  }

  private showError(msg: string): void {
    const box = this.el.querySelector<HTMLElement>('.captions')!;
    box.hidden = false;
    box.innerHTML = `<p class="error">${escapeHtml(msg)}</p>`;
    if (msg.includes('Ajustes')) this.settings.show(msg);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
}
