/**
 * Llama a fn cuando se toca un elemento que coincide con `selector` dentro de root.
 *
 * Safari en iPad a veces no genera "click" con el Apple Pencil (la punta se mueve
 * un poquito al tocar). Por eso se activa al levantar el lápiz, el dedo o el mouse
 * sobre el mismo elemento donde se empezó. El teclado (Enter/Espacio) también funciona.
 * Tocar dentro de root nunca dibuja ni mueve la pizarra.
 */
export function onTap(root: HTMLElement, selector: string, fn: (el: HTMLElement) => void): void {
  let pressed: HTMLElement | null = null;
  const find = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>(selector);
  const usable = (el: HTMLElement | null): el is HTMLElement =>
    !!el && root.contains(el) && !(el as HTMLButtonElement).disabled;

  root.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    pressed = find(e);
  });
  root.addEventListener('pointerup', (e) => {
    const el = find(e);
    if (usable(el) && el === pressed) fn(el);
    pressed = null;
  });
  root.addEventListener('pointercancel', () => (pressed = null));
  root.addEventListener('click', (e) => {
    const el = find(e);
    if (usable(el) && e.detail === 0) fn(el);
  });
}
