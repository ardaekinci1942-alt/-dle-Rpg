/** Shared UI pieces: item cells and rows, stat lines, modals and toasts. */

import { fmt, fmtSigned, pct } from '../core/format';
import {
  BASE_BY_ID, type Item, SET_BY_ID, UNIQUE_BY_ID,
  itemQuality, itemScore, itemStats, tierFor, weaponSwing,
} from '../data/items';
import { STAT_META, type StatKey, statEntries } from '../data/stats';
import { affixLines, itemName } from '../game/naming';
import { t, tKey } from '../i18n';
import { chapterNumber, endlessChapter, zoneById } from '../data/zones';
import { assetUrl, icon, sprite } from '../render/assets';
import { FRAME_COUNT } from '../render/anim';
import { type Attrs, append, h, pixelImg } from './dom';

/**
 * A zone's name, written out.
 *
 * Authored zones have their own; generated chapters share one string with the
 * chapter number substituted, which is how a road that never ends still reads
 * as somewhere rather than as `endless_41`.
 */
export function zoneTitle(id: string): string {
  const zone = zoneById(id);
  if (!zone) return id;
  return endlessChapter(id) === null
    ? tKey(zone.label)
    : tKey(zone.label, { n: chapterNumber(id) });
}

export function iconUrl(name: string): string {
  return assetUrl(icon(name));
}

/**
 * A creature's face, cut out of its animation strip.
 *
 * Every creature ships as one 22-frame row, so showing a portrait is a matter
 * of framing the first cell rather than of shipping a second image per
 * creature. Kept as a background rather than an `<img>` because that is what
 * lets the frame be cropped without a canvas.
 */
export function spriteFace(spriteId: string, size = 48): HTMLElement {
  const url = assetUrl(sprite(spriteId));
  return h('span', {
    class: 'sprite-face',
    style: `width:${size}px;height:${size}px;`
      + `background-image:url(${url});`
      + `background-size:${size * FRAME_COUNT}px ${size}px`,
  });
}

export function itemIcon(item: Item): string {
  return iconUrl(BASE_BY_ID[item.base]?.icon ?? 'lootbox');
}

/** A square item tile, as used by the bag grid and the equipment doll. */
export function itemCell(
  item: Item | null,
  opts: { onClick?: () => void; upgrade?: boolean; placeholder?: string } = {},
): HTMLElement {
  const attrs: Attrs = {
    class: item ? `item-cell rarity-${item.rarity}` : 'item-cell empty',
    type: 'button',
  };
  if (opts.onClick) attrs.onclick = opts.onClick;

  if (!item) {
    return h('button', attrs,
      opts.placeholder ? h('span', { class: 'tiny faint' }, opts.placeholder) : null);
  }

  return h('button', attrs,
    pixelImg(itemIcon(item), itemName(item)),
    h('span', { class: 'ilvl num' }, String(item.ilvl)),
    item.locked ? h('span', { class: 'lock' }, '🔒') : null,
    opts.upgrade ? h('span', { class: 'up', title: t('bag.upgrade') }, '▲') : null,
  );
}

/** A wide item row with name, rarity and a trailing slot for actions. */
export function itemRow(item: Item, side?: Node | null, onClick?: () => void): HTMLElement {
  const base = BASE_BY_ID[item.base];
  const row = h('div', { class: 'item-row' },
    h('div', { class: `item-cell cell rarity-${item.rarity}` }, pixelImg(itemIcon(item), '')),
    h('div', { class: 'body' },
      h('div', { class: `name text-${item.rarity}` }, itemName(item)),
      h('div', { class: 'tiny faint' },
        `${tKey(`rarity.${item.rarity}`)} · ${base ? tKey(`slot.${base.slot === 'ring' ? 'ring1' : base.slot}`) : ''} · ${t('ui.ilvl', { level: item.ilvl })}`),
    ),
    side ? h('div', { class: 'side' }, side) : null,
  );
  if (onClick) row.addEventListener('click', onClick);
  return row;
}

/** Formats one stat according to its metadata. */
export function formatStat(key: StatKey, value: number): string {
  return STAT_META[key].format === 'percent' ? `+${pct(value)}` : fmtSigned(value, 0);
}

export function statRow(label: string, value: string, className = ''): HTMLElement {
  return h('div', { class: `row ${className}` },
    h('span', { class: 'label' }, label),
    h('span', { class: 'value num' }, value),
  );
}

/** Stat rows in two columns. A panel of them reads as a table rather than a
 *  list, and the hero sheet stops being three phone screens of scrolling. */
export function statGrid(...rows: (HTMLElement | null)[]): HTMLElement {
  return h('div', { class: 'statgrid' }, ...rows);
}

/**
 * The full detail block for an item: implicit stats, rolled affixes with a
 * quality bar each, and a comparison against whatever occupies its slot.
 */
/** A 0..1 quality read-out with a coloured bar. */
function qualityBar(quality: number): HTMLElement {
  const pctValue = Math.round(quality * 100);
  const tone = quality >= 0.9 ? 'var(--gold)'
    : quality >= 0.7 ? 'var(--uncommon)'
    : quality >= 0.4 ? 'var(--rare)'
    : 'var(--text-faint)';
  return h('div', { class: 'quality' },
    h('span', { class: 'tiny faint' }, t('item.quality')),
    h('span', { class: 'quality-track' },
      h('i', { style: `width:${pctValue}%;background:${tone}` })),
    h('span', { class: 'tiny num', style: `color:${tone}` },
      quality >= 0.985 ? t('item.perfect') : `${pctValue}%`),
  );
}

/**
 * The full detail block for an item.
 *
 * Deliberately dense: an ARPG lives on being able to compare two drops, so
 * everything that differs between them is on the card - rolled base stats,
 * swing time, each affix with how well it rolled, the set it belongs to, and
 * the delta against what is currently worn.
 */
export function itemDetail(item: Item, equipped: Item | null): HTMLElement {
  const base = BASE_BY_ID[item.base];
  const stats = itemStats(item);
  const score = itemScore(item);
  const otherScore = equipped ? itemScore(equipped) : 0;
  const delta = score - otherScore;
  const unique = item.unique ? UNIQUE_BY_ID[item.unique] : undefined;
  const set = item.set ? SET_BY_ID[item.set] : undefined;

  const implicitKeys = new Set(Object.keys(base?.implicit ?? {}));
  const implicits = statEntries(stats).filter(([key]) => implicitKeys.has(key));
  const rest = statEntries(stats).filter(([key]) => !implicitKeys.has(key));

  return h('div', {},
    h('div', { class: 'item-row' },
      h('div', { class: `item-cell cell rarity-${item.rarity}` }, pixelImg(itemIcon(item), '')),
      h('div', { class: 'body' },
        h('div', { class: `name text-${item.rarity}` },
          unique ? tKey(unique.label) : itemName(item)),
        h('div', { class: 'tiny faint' },
          `${tKey(`rarity.${item.rarity}`)} · ${tKey(tierFor(item.ilvl).label)}`
          + ` · ${t('ui.ilvl', { level: item.ilvl })}`),
        set ? h('div', { class: 'tiny text-uncommon' }, tKey(set.label)) : null,
      ),
    ),

    unique ? h('p', { class: 'tiny flavor' }, tKey(unique.flavor)) : null,

    qualityBar(itemQuality(item)),

    base?.swing
      ? h('div', { class: 'panel tight', style: 'margin-top:8px' },
          statRow(t('item.speed'), `${weaponSwing(item).toFixed(2)}s`),
        )
      : null,

    implicits.length
      ? h('div', { class: 'panel tight', style: 'margin-top:8px' },
          h('div', { class: 'panel-title' }, t('item.implicit')),
          ...implicits.map(([key, value]) =>
            statRow(tKey(STAT_META[key].label), formatStat(key, value))))
      : null,

    item.affixes.length
      ? h('div', { class: 'panel tight', style: 'margin-top:8px' },
          h('div', { class: 'panel-title' }, t('item.affixes')),
          ...affixLines(item).map((line) =>
            h('div', { class: 'affix-line' },
              h('span', { class: 'q' }, h('i', { style: `width:${(line.quality * 100).toFixed(0)}%` })),
              h('span', {}, `${line.label} ${line.value}`),
            )))
      : null,

    rest.length && !item.affixes.length
      ? h('div', { class: 'panel tight', style: 'margin-top:8px' },
          ...rest.map(([key, value]) =>
            statRow(tKey(STAT_META[key].label), formatStat(key, value))))
      : null,

    set ? setBlock(set.id, item) : null,

    equipped && equipped.uid !== item.uid
      ? h('div', {
          class: 'panel tight center',
          style: `margin-top:8px;color:${delta > 0 ? 'var(--heal)' : delta < 0 ? 'var(--blood)' : 'var(--text-dim)'}`,
        }, `${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${fmt(Math.abs(delta), 0)}`)
      : null,
  );
}

/** The set's tier list, with the tiers this item could unlock. */
function setBlock(setId: string, _item: Item): HTMLElement | null {
  const def = SET_BY_ID[setId];
  if (!def) return null;
  return h('div', { class: 'panel tight set-block', style: 'margin-top:8px' },
    h('div', { class: 'panel-title' }, tKey(def.label)),
    ...def.tiers.map((tier) =>
      h('div', { class: 'tiny set-tier' },
        h('span', { class: 'faint' }, t('set.bonus', { pieces: tier.pieces })),
        h('span', {}, Object.entries(tier.stats)
          .filter(([, v]) => v)
          .map(([key, value]) => `${tKey(STAT_META[key as StatKey].label)} ${formatStat(key as StatKey, value as number)}`)
          .join(', ')),
      )),
  );
}

// --------------------------------------------------------------------------
// modal
// --------------------------------------------------------------------------
export interface ModalOptions {
  title: string;
  body: Node | Node[];
  actions?: HTMLElement[];
  onClose?: () => void;
  /** Whether a tap on the scrim closes it. */
  dismissable?: boolean;
  /**
   * Forces the ✕ on even when the scrim is inert.
   *
   * A modal that cannot be dismissed by tapping away still needs an exit, or
   * it is a trap the moment anything queues up behind it.
   */
  closable?: boolean;
}

let modalRoot: HTMLElement | null = null;
/** Detaches the open modal's scrim handler; one modal is open at a time. */
let scrimListener: (() => void) | null = null;
/**
 * Which modal currently owns the root.
 *
 * Opening a modal while one is already up replaces it in place, so the old
 * one's `close` is still held by its own scrim handler, its action buttons and
 * any timer that captured it. Without a generation to check against, that
 * stale close tears down whichever modal happens to be on screen now - the
 * player presses something, it opens, and a handler left over from a card they
 * closed minutes ago wipes it. Which looks exactly like the button not
 * working.
 */
let modalGeneration = 0;

function ensureModalRoot(): HTMLElement {
  if (modalRoot) return modalRoot;
  modalRoot = h('div', { class: 'modal-root' });
  document.body.appendChild(modalRoot);
  return modalRoot;
}

export function openModal(options: ModalOptions): () => void {
  const root = ensureModalRoot();
  const dismissable = options.dismissable !== false;

  // Whatever was up is superseded: drop its scrim handler rather than leaving
  // it attached to the shared root for the rest of the session.
  scrimListener?.();
  scrimListener = null;
  const generation = ++modalGeneration;

  const close = () => {
    // A close from a superseded modal is a no-op. It must not clear the root
    // and it must not run its onClose - for a story card that would drain the
    // queue a second time and eat the next chapter.
    if (generation !== modalGeneration) return;
    scrimListener?.();
    scrimListener = null;
    root.classList.remove('open');
    root.replaceChildren();
    options.onClose?.();
  };

  const body = h('div', { class: 'modal-body' });
  append(body, Array.isArray(options.body) ? options.body : [options.body]);

  const modal = h('div', { class: 'modal' },
    h('div', { class: 'modal-head' },
      h('h3', {}, options.title),
      dismissable || options.closable
        ? h('button', { class: 'btn ghost small', onclick: close }, '\u2715')
        : null,
    ),
    body,
    options.actions?.length ? h('div', { class: 'modal-foot' }, ...options.actions) : null,
  );

  root.replaceChildren(modal);
  root.classList.add('open');
  if (dismissable) {
    // Not `{ once: true }`: that listener is spent by the *first* click
    // anywhere in the overlay, including one on the card itself, after which
    // tapping outside does nothing for the rest of the modal's life. It is
    // removed on close instead.
    const onScrim = (e: Event) => { if (e.target === root) close(); };
    root.addEventListener('click', onScrim);
    scrimListener = () => root.removeEventListener('click', onScrim);
  }
  return close;
}

export function confirmModal(title: string, message: string, onConfirm: () => void): void {
  const close = openModal({
    title,
    body: h('p', { class: 'dim' }, message),
    actions: [
      h('button', { class: 'btn ghost', onclick: () => close() }, t('ui.cancel')),
      h('button', {
        class: 'btn danger',
        onclick: () => { close(); onConfirm(); },
      }, t('ui.confirm')),
    ],
  });
}

// --------------------------------------------------------------------------
// toasts
// --------------------------------------------------------------------------
let toastRoot: HTMLElement | null = null;

export function toast(message: string, color?: string): void {
  if (!toastRoot) {
    toastRoot = h('div', { class: 'toasts' });
    document.body.appendChild(toastRoot);
  }
  const el = h('div', { class: 'toast', style: color ? `color:${color}` : '' }, message);
  toastRoot.appendChild(el);
  // Keep the stack short so a burst of drops does not cover the screen.
  while (toastRoot.childElementCount > 4) toastRoot.firstElementChild?.remove();
  setTimeout(() => el.remove(), 2600);
}
