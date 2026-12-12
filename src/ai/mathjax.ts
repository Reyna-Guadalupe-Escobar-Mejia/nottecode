/**
 * Convierte LaTeX en SVG con MathJax. Este archivo se carga solo la primera vez que la IA
 * escribe una fórmula (es pesado), así la app abre rápido.
 */
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const doc = mathjax.document('', {
  InputJax: new TeX({ packages: ['base', 'ams'] }),
  // fontCache 'none': cada letra viene como su propio contorno (sin <use>), más fácil de convertir.
  OutputJax: new SVG({ fontCache: 'none' }),
});

/** Devuelve el <svg> de la fórmula como texto. */
export function texToSvg(tex: string): string {
  const node = doc.convert(tex, { display: true });
  return adaptor.innerHTML(node);
}
