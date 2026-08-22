/**
 * Image loading.
 *
 * Sprites are requested by logical name and cached forever - there are only
 * about a hundred of them and they are tiny. A failed load resolves to a
 * placeholder rather than rejecting, because a missing texture should show up
 * as an obvious magenta box in one corner of the screen, not take down the
 * render loop.
 */

const BASE = import.meta.env.BASE_URL ?? './';

/**
 * Assets inlined as data URIs by `tools/bundle.mjs`.
 *
 * The single-file build has no server to fetch from, and the paths the game
 * asks for are built at runtime rather than written as literals, so a bundler
 * cannot rewrite them. A lookup table injected ahead of the app closes that
 * gap without the rest of the code knowing which build it is running in.
 */
const INLINE: Record<string, string> | undefined =
  (globalThis as { __AETHER_ASSETS__?: Record<string, string> }).__AETHER_ASSETS__;

const cache = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();

let placeholder: HTMLImageElement | null = null;

function makePlaceholder(): HTMLImageElement {
  if (placeholder) return placeholder;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ff00ff';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 8, 8);
  ctx.fillRect(8, 8, 8, 8);
  const img = new Image();
  img.src = canvas.toDataURL();
  placeholder = img;
  return img;
}

export function assetUrl(path: string): string {
  return INLINE?.[path] ?? `${BASE}assets/${path}`;
}

export function loadImage(path: string): Promise<HTMLImageElement> {
  const cached = cache.get(path);
  if (cached) return Promise.resolve(cached);

  const inFlight = pending.get(path);
  if (inFlight) return inFlight;

  const promise = new Promise<HTMLImageElement>((resolve) => {
    const img = new Image();
    img.onload = () => {
      cache.set(path, img);
      pending.delete(path);
      resolve(img);
    };
    img.onerror = () => {
      const fallback = makePlaceholder();
      cache.set(path, fallback);
      pending.delete(path);
      console.warn(`[assets] missing texture: ${path}`);
      resolve(fallback);
    };
    img.src = assetUrl(path);
  });
  pending.set(path, promise);
  return promise;
}

/** Synchronous lookup for the render loop; returns null until loaded. */
export function getImage(path: string): HTMLImageElement | null {
  const img = cache.get(path);
  if (img) return img;
  void loadImage(path);
  return null;
}

export const sprite = (id: string) => `sprites/${id}.png`;
export const icon = (id: string) => `icons/${id}.png`;
export const zoneBand = (zone: string, band: 'sky' | 'far' | 'mid' | 'ground' | 'frame') =>
  `zones/${zone}_${band}.png`;

/** Warms the caches a zone needs before the player gets there. */
export async function preloadZone(zone: string, enemyIds: string[]): Promise<void> {
  await Promise.all([
    ...(['sky', 'far', 'mid', 'ground', 'frame'] as const).map((b) => loadImage(zoneBand(zone, b))),
    ...enemyIds.map((id) => loadImage(sprite(id))),
  ]);
}

export async function preloadCore(): Promise<void> {
  await Promise.all([
    ...['novice', 'adventurer', 'knight', 'champion'].map((t) => loadImage(sprite(`hero_${t}`))),
    ...['sword', 'axe', 'mace', 'dagger', 'spear', 'bow', 'staff'].map((w) =>
      loadImage(sprite(`weapon_${w}`))),
    loadImage('ui/emblem.png'),
  ]);
}
