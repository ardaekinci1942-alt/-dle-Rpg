/** Shared UI pieces: item cells and rows, stat lines, modals and toasts. */

import { fmt, fmtSigned, pct } from '../core/format';
import { BASE_BY_ID, type Item, RARITY_INDEX, type Rarity, itemScore, itemStats } from '../data/items';
import { STAT_META, type StatKey, statEntries } from '../data/stats';
import { affixLines, itemName } from '../game/naming';
import { t, tKey } from '../i18n';
import { icon } from '../render/assets';
import { assetUrl } from '../render/assets';
import { type Attrs, append, h, pixelImg } from './dom';

export function iconUrl(name: string): string {
  return assetUrl(icon(name));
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

/**
 * The full detail block for an item: implicit stats, rolled affixes with a
 * quality bar each, and a comparison against whatever occupies its slot.
 */
export function itemDetail(item: Item, equipped: Item | null): HTMLElement {
  const stats = itemStats(item);
  const score = itemScore(item);
  const otherScore = equipped ? itemScore(equipped) : 0;
  const delta = score - otherScore;

  return h('div', {},
    h('div', { class: 'item-row' },
      h('div', { class: `item-cell cell rarity-${item.rarity}` }, pixelImg(itemIcon(item), '')),
      h('div', { class: 'body' },
        h('div', { class: `name text-${item.rarity}` }, itemName(item)),
        h('div', { class: 'tiny faint' },
          `${tKey(`rarity.${item.rarity}`)} · ${t('ui.ilvl', { level: item.ilvl })}`),
      ),
    ),

    h('div', { class: 'panel tight', style: 'margin-top:10px' },
      ...statEntries(stats).map(([key, value]) =>
        statRow(tKey(STAT_META[key].label), formatStat(key, value))),
    ),

    item.affixes.length
      ? h('div', { class: 'panel tight', style: 'margin-top:8px;display:flex;flex-direction:column;gap:5px' },
          ...affixLines(item).map((line) =>
            h('div', { class: 'affix-line' },
              h('span', { class: 'q' }, h('i', { style: `width:${(line.quality * 100).toFixed(0)}%` })),
              h('span', {}, `${line.label} ${line.value}`),
            )))
      : null,

    equipped && equipped.uid !== item.uid
      ? h('div', {
          class: 'panel tight center',
          style: `margin-top:8px;color:${delta > 0 ? 'var(--heal)' : delta < 0 ? 'var(--blood)' : 'var(--text-dim)'}`,
        }, `${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${fmt(Math.abs(delta), 0)}`)
      : null,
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
  dismissable?: boolean;
}

let modalRoot: HTMLElement | null = null;

function ensureModalRoot(): HTMLElement {
  if (modalRoot) return modalRoot;
  modalRoot = h('div', { class: 'modal-root' });
  document.body.appendChild(modalRoot);
  return modalRoot;
}

export function openModal(options: ModalOptions): () => void {
  const root = ensureModalRoot();
  const dismissable = options.dismissable !== false;

  const close = () => {
    root.classList.remove('open');
    root.replaceChildren();
    options.onClose?.();
  };

  const body = h('div', { class: 'modal-body' });
  append(body, Array.isArray(options.body) ? options.body : [options.body]);

  const modal = h('div', { class: 'modal' },
    h('div', { class: 'modal-head' },
      h('h3', {}, options.title),
      dismissable ? h('button', { class: 'btn ghost small', onclick: close }, '✕') : null,
    ),
    body,
    options.actions?.length ? h('div', { class: 'modal-foot' }, ...options.actions) : null,
  );

  root.replaceChildren(modal);
  root.classList.add('open');
  if (dismissable) {
    root.addEventListener('click', (e) => {
      if (e.target === root) close();
    }, { once: true });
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

export function rarityAtLeast(rarity: Rarity, floor: Rarity): boolean {
  return RARITY_INDEX[rarity] >= RARITY_INDEX[floor];
}
