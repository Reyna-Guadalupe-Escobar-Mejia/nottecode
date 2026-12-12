import { LiveCall } from './ai/call';
import { BoardVision, MAX_SIDE } from './ai/vision';
import { Painter } from './ai/painter';
import { drawLabels, findBlocks, type Block } from './ai/blocks';
import { DrawTools } from './ai/tools';
import { preloadWriting } from './ai/writing';
import type { Bounds } from './board/geometry';
import { BoardInput } from './board/input';
import { CallWidget } from './ui/callWidget';
import { SettingsDialog } from './ui/settingsDialog';
import { BoardModel } from './board/model';
import { Renderer, renderImage } from './board/render';
import { Viewport } from './board/viewport';
import { ToolState } from './state';
import { BoardSession } from './storage/session';
import { BoardsPanel } from './ui/boardsPanel';
import { exportPng } from './ui/export';
import { Toolbar } from './ui/toolbar';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <canvas id="base"></canvas>
  <canvas id="live"></canvas>
  <div id="toolbar"></div>
`;

const model = new BoardModel();
const viewport = new Viewport();
const tools = new ToolState();
const renderer = new Renderer(
  document.querySelector<HTMLCanvasElement>('#base')!,
  document.querySelector<HTMLCanvasElement>('#live')!,
  viewport,
  () => model.strokes,
);
const session = new BoardSession(model, viewport, renderer);
const panel = new BoardsPanel(session);

const onViewChange = () => {
  renderer.invalidate();
  toolbar.updateZoom();
  session.viewChanged();
  vision.changed();
};

const toolbar = new Toolbar(document.querySelector<HTMLElement>('#toolbar')!, {
  tools,
  model,
  viewport,
  renderer,
  onViewChange,
  onOpenBoards: () => void panel.show(),
  onExport: () => exportPng(model.strokes, renderer.background, session.meta?.name ?? 'pizarra'),
  getTitle: () => session.meta?.name ?? '',
});
new BoardInput(document.querySelector<HTMLElement>('#live')!, model, viewport, renderer, tools, onViewChange, () =>
  vision.changed(),
);

model.onChange(() => renderer.invalidate());
session.onChange(() => toolbar.update());
window.addEventListener('resize', () => renderer.resize());

void session.start();

// Llamada de voz con la IA.
const settingsDialog = new SettingsDialog();
const call = new LiveCall();

// La IA "ve" lo que tienes en pantalla (como cuando compartes pantalla).
const visibleArea = (): Bounds => {
  const a = viewport.toWorld(0, 0);
  const b = viewport.toWorld(renderer.width, renderer.height);
  return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
};
/** Zona de la pizarra de la última imagen que vio la IA (sus coordenadas se refieren a ella). */
let seenArea: Bounds | null = null;
/** Bloques numerados de esa misma imagen. */
let seenBlocks: Block[] = [];
const vision = new BoardVision(
  () => call.connected,
  () => {
    const area = visibleArea();
    seenArea = area;
    seenBlocks = findBlocks(model.strokes, area);
    const ppu = MAX_SIDE / Math.max(area.maxX - area.minX, area.maxY - area.minY);
    // Incluye lo que señalas con el puntero, para que la IA sepa de qué hablas.
    const img = renderImage([...model.strokes, ...renderer.visibleLasers()], renderer.background, area, ppu);
    // Números de bloque: solo los ve la IA, para que señale con precisión.
    drawLabels(img, seenBlocks, area, ppu);
    return img;
  },
  (img) => call.sendImage(img),
);
renderer.onLasersGone = () => vision.changed();
call.onConnected = () => {
  vision.sendNow();
  preloadWriting(); // letra manuscrita y fórmulas de la IA, para que escriba sin espera
};

// La IA dibuja: sus funciones se convierten en trazos a mano alzada.
const painter = new Painter(model, viewport, renderer);
const drawTools = new DrawTools(
  painter,
  model,
  () => seenArea ?? visibleArea(),
  () => seenBlocks,
);
call.onToolCall = (c) => drawTools.run(c);
call.onToolCancel = (ids) => painter.cancel(ids);
model.onChange(() => vision.changed());

const callWidget = new CallWidget(call, settingsDialog, vision, {
  has: () => model.strokes.some((s) => s.author === 'ai'),
  clear: () => {
    painter.cancel();
    model.remove(model.strokes.filter((s) => s.author === 'ai'));
  },
});
model.onChange(() => callWidget.refreshMarks());

// Atajos de teclado (para cuando uses la PC o un teclado con el iPad).
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest?.('input, textarea, select')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) model.redo();
    else model.undo();
  } else if (mod && key === 'y') {
    e.preventDefault();
    model.redo();
  } else if (!mod) {
    if (key === 'p') tools.setTool('pen');
    else if (key === 'h') tools.setTool('highlighter');
    else if (key === 'e') tools.setTool('eraser');
    else if (key === 'l') tools.setTool('laser');
    else if (key === 'escape') {
      panel.hide();
      settingsDialog.hide();
    }
  }
});

// Safari en iPad: evita el zoom de la página y el desplazamiento elástico
// (excepto en listas que sí deben desplazarse, como la de pizarras).
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener(
  'touchmove',
  (e) => {
    if (!(e.target as HTMLElement).closest?.('.scrollable')) e.preventDefault();
  },
  { passive: false },
);

// App instalable y que abre sin internet (solo en la versión publicada).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
}
