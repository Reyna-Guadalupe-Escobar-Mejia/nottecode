import { contentBounds, renderImage, type Background } from '../board/render';
import type { Stroke } from '../board/types';

const MAX_SIDE = 8000;

function dataUrlToBlob(url: string): Blob {
  const [head, data] = url.split(',');
  const type = head.match(/data:(.*?);/)?.[1] ?? 'image/png';
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Exporta la pizarra como imagen PNG.
 * En el iPad abre el menú de compartir (Guardar imagen, Archivos, AirDrop…).
 * En la PC la descarga.
 * Todo es síncrono hasta llamar a share(): Safari solo lo permite justo después del toque.
 */
export function exportPng(strokes: readonly Stroke[], bg: Background, name: string): void {
  const area = contentBounds(strokes);
  if (!area) {
    alert('La pizarra está vacía.');
    return;
  }
  const w = area.maxX - area.minX;
  const h = area.maxY - area.minY;
  const ppu = Math.min(2, MAX_SIDE / w, MAX_SIDE / h);
  const blob = dataUrlToBlob(renderImage(strokes, bg, area, ppu).toDataURL('image/png'));
  const fileName = `${name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'pizarra'}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file] }).catch((err: unknown) => {
      if ((err as Error).name !== 'AbortError') download(blob, fileName);
    });
    return;
  }
  download(blob, fileName);
}

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
