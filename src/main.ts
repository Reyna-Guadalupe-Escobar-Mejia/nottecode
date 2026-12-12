// Fase 0: página de prueba.
// Comprueba que la app abre en el iPad y que el Apple Pencil se distingue del dedo.
// En la Fase 1 esto se reemplaza por la pizarra de verdad.

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header>
    <h1>Nottecode — ¡Hola! 👋</h1>
    <p>Fase 0 · Dibuja abajo. <span id="estado">Esperando lápiz…</span></p>
  </header>
  <canvas id="prueba"></canvas>
`;

const canvas = document.querySelector<HTMLCanvasElement>('#prueba')!;
const estado = document.querySelector<HTMLSpanElement>('#estado')!;
const ctx = canvas.getContext('2d')!;

function ajustarTamano(): void {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}
ajustarTamano();
window.addEventListener('resize', ajustarTamano);

let anterior: { x: number; y: number } | null = null;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  anterior = { x: e.offsetX, y: e.offsetY };
});

canvas.addEventListener('pointermove', (e) => {
  estado.textContent =
    `Dispositivo: ${e.pointerType === 'pen' ? '✏️ lápiz' : e.pointerType === 'touch' ? '👆 dedo' : '🖱️ mouse'}` +
    ` · presión: ${e.pressure.toFixed(2)}`;
  if (!anterior) return;
  // El lápiz dibuja en negro con grosor según la presión; el dedo, en gris fino.
  const esLapiz = e.pointerType === 'pen';
  ctx.strokeStyle = esLapiz ? '#1b1b1b' : '#9a9a9a';
  ctx.lineWidth = esLapiz ? 1 + e.pressure * 5 : 2;
  ctx.beginPath();
  ctx.moveTo(anterior.x, anterior.y);
  ctx.lineTo(e.offsetX, e.offsetY);
  ctx.stroke();
  anterior = { x: e.offsetX, y: e.offsetY };
});

const soltar = () => { anterior = null; };
canvas.addEventListener('pointerup', soltar);
canvas.addEventListener('pointercancel', soltar);
