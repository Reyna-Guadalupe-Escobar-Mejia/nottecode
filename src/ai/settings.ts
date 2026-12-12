/** Ajustes de la IA. Se guardan solo en este dispositivo (nunca en GitHub). */
export interface AiSettings {
  apiKey: string;
  model: string;
  voice: string;
  language: string;
  /** Con audífonos puedes interrumpir hablando; sin ellos el micrófono se pausa mientras la IA habla. */
  headphones: boolean;
}

const KEY = 'nottecode:ia';

export const DEFAULTS: AiSettings = {
  apiKey: '',
  // Modelo de voz en tiempo real de Gemini. Si Google lo cambia, se ajusta aquí o en Ajustes.
  model: 'gemini-4-live',
  voice: 'Kore',
  language: 'es-US',
  headphones: false,
};

export const VOICES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'];

export function loadSettings(): AiSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: AiSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
