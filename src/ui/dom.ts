/**
 * A very small DOM helper.
 *
 * The game re-renders whole panels on state changes rather than diffing, which
 * is fine at this scale and avoids pulling in a framework for what is mostly
 * static lists. `h()` exists so that building those panels reads like markup
 * instead of forty lines of createElement.
 */

type Child = Node | string | number | false | null | undefined;

export interface Attrs {
  class?: string;
  id?: string;
  title?: string;
  disabled?: boolean;
  value?: string;
  type?: string;
  src?: string;
  alt?: string;
  href?: string;
  style?: string;
  /** Anything else lands as a plain attribute; `data-*` and aria included. */
  [key: string]: unknown;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'style') el.setAttribute('style', String(value));
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'disabled') {
      if (value) el.setAttribute('disabled', '');
    } else {
      el.setAttribute(key, String(value));
    }
  }

  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function replace(el: Element, ...children: Child[]): void {
  clear(el);
  append(el, children);
}

export function qs<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`element not found: ${selector}`);
  return found;
}

/** A horizontal progress bar; `fill` is 0..1. */
export function bar(fill: number, className = '', label?: string): HTMLElement {
  const pct = Math.max(0, Math.min(1, fill)) * 100;
  return h('div', { class: `bar ${className}` },
    h('div', { class: 'bar-fill', style: `width:${pct.toFixed(2)}%` }),
    label ? h('span', { class: 'bar-label' }, label) : null,
  );
}

/** Pixel-art image; the CSS pins `image-rendering: pixelated`. */
export function pixelImg(src: string, alt = '', className = ''): HTMLImageElement {
  return h('img', { class: `pixel ${className}`, src, alt, loading: 'lazy' });
}
