/** Audio de la llamada: micrófono → Gemini (PCM 16 kHz) y Gemini → altavoz (PCM 24 kHz). */

const IN_RATE = 16000;
const OUT_RATE = 24000;
const CHUNK = IN_RATE / 10; // se envía cada ~100 ms

// Procesador que corre en el hilo de audio y nos pasa los bloques del micrófono.
const WORKLET = `
class MicTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('mic-tap', MicTap);
`;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Micrófono: convierte la voz a PCM 16 bits, 16 kHz, en trozos codificados en base64. */
export class Mic {
  /** Silenciado por ti (botón 🎤). */
  muted = false;
  /** Pausado por la app mientras la IA habla (modo altavoz). */
  paused = false;
  /** Nivel de voz reciente (0–1), para la animación. */
  level = 0;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private tail = new Float32Array(0);
  private t = 0;
  private out: number[] = [];

  constructor(
    private ctx: AudioContext,
    private onChunk: (base64: string) => void,
  ) {}

  /**
   * El cancelador de eco del sistema queda apagado: en el iPad sube y baja el volumen de la voz
   * de la IA. En su lugar, sin audífonos la app pausa el micrófono mientras la IA habla
   * (ver LiveCall), así la IA no se escucha a sí misma.
   */
  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'mic-tap');
    this.node.port.onmessage = (e) => this.push(e.data as Float32Array);
    source.connect(this.node);
    this.node.connect(this.ctx.destination); // no suena: el procesador no escribe nada en su salida
  }

  stop(): void {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.node = null;
    this.stream = null;
  }

  /** Cambia la frecuencia de muestreo del micrófono (p. ej. 48 kHz) a 16 kHz. */
  private push(input: Float32Array): void {
    let peak = 0;
    for (const v of input) peak = Math.max(peak, Math.abs(v));
    const off = this.muted || this.paused;
    this.level = off ? 0 : Math.max(peak, this.level * 0.85);
    if (off) {
      // Descarta lo que quedaba a medias para no mandar un trozo viejo al reanudar.
      this.out = [];
      this.tail = new Float32Array(0);
      this.t = 0;
      return;
    }

    const data = new Float32Array(this.tail.length + input.length);
    data.set(this.tail);
    data.set(input, this.tail.length);
    const ratio = this.ctx.sampleRate / IN_RATE;
    let t = this.t;
    while (t + 1 < data.length) {
      const i = Math.floor(t);
      const f = t - i;
      this.out.push(data[i] * (1 - f) + data[i + 1] * f);
      t += ratio;
    }
    const keep = Math.floor(t);
    this.tail = data.slice(keep);
    this.t = t - keep;

    while (this.out.length >= CHUNK) {
      const block = this.out.splice(0, CHUNK);
      const pcm = new Int16Array(block.length);
      for (let i = 0; i < block.length; i++) {
        const s = Math.max(-1, Math.min(1, block[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.onChunk(toBase64(new Uint8Array(pcm.buffer)));
    }
  }
}

/** Altavoz: reproduce en orden los trozos de voz que manda Gemini. */
export class Speaker {
  onIdle: () => void = () => {};
  private next = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private output: AudioNode;

  constructor(private ctx: AudioContext) {
    // Emparejador de volumen: baja las partes fuertes y sube el conjunto,
    // para que la voz de la IA suene pareja aunque Gemini cambie de intensidad.
    const leveler = ctx.createDynamicsCompressor();
    leveler.threshold.value = -26;
    leveler.knee.value = 12;
    leveler.ratio.value = 6;
    leveler.attack.value = 0.005;
    leveler.release.value = 0.3;
    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;
    leveler.connect(makeup).connect(ctx.destination);
    this.output = leveler;
  }

  get playing(): boolean {
    return this.sources.size > 0;
  }

  play(base64: string): void {
    const bytes = fromBase64(base64);
    const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
    if (pcm.length === 0) return;
    const buffer = this.ctx.createBuffer(1, pcm.length, OUT_RATE);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.output);
    const at = Math.max(this.next, this.ctx.currentTime + 0.04);
    src.start(at);
    this.next = at + buffer.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      if (this.sources.size === 0) this.onIdle();
    };
  }

  /** Corta la voz (cuando interrumpes a la IA). */
  stop(): void {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // ya había terminado
      }
    }
    this.sources.clear();
    this.next = 0;
  }
}
