import {
  FunctionResponseScheduling,
  GoogleGenAI,
  MediaResolution,
  Modality,
  type FunctionCall,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { Mic, Speaker } from './audio';
import { TUTOR_PROMPT } from './prompt';
import { DRAW_TOOLS } from './tools';
import type { AiSettings } from './settings';

export type CallState = 'idle' | 'connecting' | 'listening' | 'speaking';
export type Speakerish = 'tu' | 'ia';

const MAX_RECONNECTS = 3;
/** Espera tras terminar de hablar la IA antes de reabrir el micrófono (eco de la habitación). */
const ECHO_TAIL_MS = 350;

/**
 * Llamada de voz en tiempo real con Gemini Live.
 * Toda la conexión con Google está aquí, para que un cambio de la API toque un solo archivo.
 */
export class LiveCall {
  state: CallState = 'idle';
  onState: (s: CallState) => void = () => {};
  onCaption: (who: Speakerish, text: string) => void = () => {};
  onTurnEnd: () => void = () => {};
  onError: (msg: string) => void = () => {};

  private settings!: AiSettings;
  private ctx: AudioContext | null = null;
  private mic: Mic | null = null;
  private speaker: Speaker | null = null;
  private session: Session | null = null;
  private connId = 0;
  private handle: string | undefined;
  private reconnects = 0;
  private wakeLock: { release(): Promise<void> } | null = null;
  /** true tras tocar ✋: se descarta el resto de lo que la IA estaba diciendo. */
  private discardTurn = false;
  private resumeTimer = 0;

  /**
   * Modo altavoz (sin audífonos): el micrófono se pausa mientras la IA habla,
   * para que no se escuche a sí misma. Para interrumpirla se usa interrupt() (botón ✋).
   */
  get speakerMode(): boolean {
    return !this.settings?.headphones;
  }

  /** Corta a la IA y te deja hablar (modo altavoz). */
  interrupt(): void {
    if (this.state !== 'speaking') return;
    this.speaker?.stop();
    this.discardTurn = true;
    this.resumeMic();
    this.setState('listening');
  }

  private pauseMic(): void {
    clearTimeout(this.resumeTimer);
    if (this.speakerMode && this.mic) this.mic.paused = true;
  }

  private resumeMic(delay = 0): void {
    clearTimeout(this.resumeTimer);
    this.resumeTimer = window.setTimeout(() => {
      if (this.mic) this.mic.paused = false;
    }, delay);
  }

  get muted(): boolean {
    return this.mic?.muted ?? false;
  }
  set muted(v: boolean) {
    if (this.mic) this.mic.muted = v;
    if (v) this.session?.sendRealtimeInput({ audioStreamEnd: true });
  }
  get micLevel(): number {
    return this.mic?.level ?? 0;
  }

  /** true mientras hay conexión abierta con Gemini. */
  get connected(): boolean {
    return this.session !== null;
  }

  /** Se llama cada vez que la conexión queda lista (también tras reconectar). */
  onConnected: () => void = () => {};
  /** Ejecuta una función que pidió la IA (dibujar) y devuelve el resultado. */
  onToolCall: (c: FunctionCall) => Promise<Record<string, unknown>> = async () => ({ error: 'No disponible.' });
  /** La IA canceló funciones que había pedido (porque la interrumpiste). */
  onToolCancel: (ids: string[]) => void = () => {};

  /** Manda una imagen de la pizarra (JPEG en base64). */
  sendImage(base64Jpeg: string): void {
    this.session?.sendRealtimeInput({ video: { data: base64Jpeg, mimeType: 'image/jpeg' } });
  }

  /** Empieza la llamada. Debe llamarse directamente desde un toque (Safari lo exige para el audio). */
  async start(settings: AiSettings): Promise<void> {
    if (this.state !== 'idle') return;
    this.settings = settings;
    this.handle = undefined;
    this.reconnects = 0;
    this.setState('connecting');

    // El audio se crea dentro del toque, antes de cualquier espera.
    this.ctx = new AudioContext();
    void this.ctx.resume();
    this.speaker = new Speaker(this.ctx);
    this.speaker.onIdle = () => {
      if (this.state === 'speaking') this.setState('listening');
      this.resumeMic(ECHO_TAIL_MS);
    };
    this.discardTurn = false;

    try {
      this.mic = new Mic(this.ctx, (b64) =>
        this.session?.sendRealtimeInput({ audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } }),
      );
      await this.mic.start();
    } catch {
      this.fail('No pude usar el micrófono. Revisa que Safari tenga permiso para usarlo.');
      return;
    }

    try {
      this.wakeLock = await (navigator as any).wakeLock?.request('screen'); // que no se apague la pantalla
    } catch {
      // no es importante
    }

    await this.connect();
  }

  /** Cuelga. */
  stop(): void {
    this.connId++; // ignora los eventos de la conexión vieja
    clearTimeout(this.resumeTimer);
    this.session?.close();
    this.session = null;
    this.mic?.stop();
    this.speaker?.stop();
    void this.ctx?.close();
    void this.wakeLock?.release().catch(() => {});
    this.mic = this.speaker = this.ctx = this.wakeLock = null;
    this.setState('idle');
  }

  private async connect(): Promise<void> {
    const id = ++this.connId;
    const s = this.settings;
    const ai = new GoogleGenAI({ apiKey: s.apiKey, httpOptions: { apiVersion: 'v1beta' } });
    try {
      const session = await ai.live.connect({
        model: s.model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: TUTOR_PROMPT,
          // Funciones para dibujar en la pizarra (se ejecutan sin que la IA deje de hablar).
          tools: [{ functionDeclarations: DRAW_TOOLS }],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: s.voice } },
            languageCode: s.language,
          },
          // Calidad con la que "ve" las imágenes de la pizarra (media: legible y gasta pocos tokens).
          mediaResolution: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          // Conversaciones largas: resume el inicio en vez de cortar a los 15 minutos.
          contextWindowCompression: { slidingWindow: {} },
          // Permite reconectar sin perder la conversación (Google corta cada ~10 minutos).
          sessionResumption: this.handle ? { handle: this.handle } : {},
        },
        callbacks: {
          onmessage: (m) => id === this.connId && this.onMessage(m),
          onerror: (e) => id === this.connId && console.warn('Gemini Live error', e),
          onclose: (e) => id === this.connId && this.onClose(e),
        },
      });
      if (id !== this.connId) {
        session.close(); // colgaste mientras conectaba
        return;
      }
      this.session = session;
      this.setState(this.speaker?.playing ? 'speaking' : 'listening');
      this.onConnected();
    } catch (err) {
      if (id === this.connId) this.fail(describe(String((err as Error)?.message ?? err)));
    }
  }

  private onMessage(m: LiveServerMessage): void {
    const upd = m.sessionResumptionUpdate;
    if (upd?.resumable && upd.newHandle) this.handle = upd.newHandle;

    if (m.goAway) {
      // Google avisa que va a cortar: reconectamos ya, con la misma conversación.
      void this.reconnect();
      return;
    }

    if (m.toolCall?.functionCalls?.length) void this.runTools(m.toolCall.functionCalls);
    if (m.toolCallCancellation?.ids?.length) this.onToolCancel(m.toolCallCancellation.ids);

    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
      this.speaker?.stop();
      this.discardTurn = false;
      this.resumeMic();
      this.setState('listening');
    }
    if (!this.discardTurn) {
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) {
          this.pauseMic();
          this.speaker?.play(part.inlineData.data);
          this.setState('speaking');
        }
      }
      if (sc.outputTranscription?.text) this.onCaption('ia', sc.outputTranscription.text);
    }
    if (sc.inputTranscription?.text) this.onCaption('tu', sc.inputTranscription.text);
    if (sc.turnComplete) {
      this.discardTurn = false;
      this.onTurnEnd();
    }
  }

  private async runTools(calls: FunctionCall[]): Promise<void> {
    const session = this.session;
    // Si tocaste ✋ mientras hablaba, no dibuja lo que venía en ese turno.
    const skip = this.discardTurn;
    const functionResponses = await Promise.all(
      calls.map(async (c) => ({
        id: c.id,
        name: c.name,
        response: skip ? { error: 'La persona te interrumpió; no se dibujó.' } : await this.onToolCall(c),
        // Solo queda en el contexto: no hace que la IA vuelva a hablar.
        scheduling: FunctionResponseScheduling.SILENT,
      })),
    );
    if (session && session === this.session) session.sendToolResponse({ functionResponses });
  }

  private onClose(e: CloseEvent): void {
    this.session = null;
    if (this.state === 'idle') return;
    if (this.handle && this.reconnects < MAX_RECONNECTS) {
      void this.reconnect();
    } else {
      this.fail(describe(e.reason || `código ${e.code}`));
    }
  }

  private async reconnect(): Promise<void> {
    this.reconnects++;
    const old = this.session;
    this.session = null;
    this.connId++; // que el cierre de la vieja no cuente
    old?.close();
    this.setState('connecting');
    await this.connect();
  }

  private fail(msg: string): void {
    this.stop();
    this.onError(msg);
  }

  private setState(s: CallState): void {
    if (s === this.state) return;
    this.state = s;
    this.onState(s);
  }
}

/** Traduce los errores más comunes a algo entendible. */
function describe(raw: string): string {
  const r = raw.toLowerCase();
  if (r.includes('api key') || r.includes('api_key') || r.includes('permission') || r.includes('unauthenticated'))
    return 'La clave de Gemini no es válida. Revísala en Ajustes.';
  if (r.includes('model') && (r.includes('not found') || r.includes('not supported')))
    return 'Ese modelo de Gemini no existe o no admite voz en tiempo real. Revisa el modelo en Ajustes.';
  if (r.includes('quota') || r.includes('exhausted') || r.includes('rate'))
    return 'Se alcanzó el límite de uso de Gemini. Espera un rato e inténtalo de nuevo.';
  return `Se cortó la llamada (${raw}).`;
}
