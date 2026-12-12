import { BoardInput } from './board/input';
import { BoardModel } from './board/model';
import { Renderer } from './board/render';
import { Viewport } from './board/viewport';
import { ToolState } from './state';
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

const onViewChange = () => {
  renderer.invalidate();
  toolbar.updateZoom();
};

const toolbar = new Toolbar(document.querySelector<HTMLElement>('#toolbar')!, {
  tools,
  model,
  viewport,
  renderer,
  onViewChange,
});
new BoardInput(document.querySelector<HTMLElement>('#live')!, model, viewport, renderer, tools, onViewChange);

model.onChange(() => renderer.invalidate());
window.addEventListener('resize', () => renderer.resize());

// Atajos de teclado (para cuando uses la PC o un teclado con el iPad).
window.addEventListener('keydown', (e) => {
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
  }
});

// Safari en iPad: evita el zoom de la página y el desplazamiento elástico.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
