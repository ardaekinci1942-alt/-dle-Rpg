/**
 * Tap recognition for fingers that move.
 *
 * A browser abandons a press the moment the finger drifts more than roughly
 * ten pixels inside anything scrollable: it sends `pointercancel`, no
 * `pointerup`, and no click at all. That rule is right for a document and
 * wrong for a game. A thumb reaching across a phone drifts fifteen or twenty
 * pixels on a press the player experienced as perfectly still, and every one
 * of those presses is silently thrown away - measured here at sixteen pixels
 * of drift, ten presses out of ten did nothing.
 *
 * So this watches for the cancel and decides for itself. The test that keeps
 * it honest is not the distance but whether the pane *actually scrolled*: a
 * real scroll moves its container, and a press that moved nothing was a press
 * however much the thumb wandered. Below the browser's own threshold this
 * stays out of the way entirely and lets the real click through.
 */

/** Past this the player was dragging, whatever they meant by it. */
const TAP_SLOP = 34;
/** Longer than this is a press-and-hold, not a tap. */
const TAP_MS = 800;
/** How long to swallow a real click after sending one, so it fires once. */
const GUARD_MS = 400;

const SELECTOR = 'button, .tab, .chip, .item-cell, .cooldown, .currency,'
  + ' .zone-card, .dungeon, .item-row, .chest-strip, .skill-card, [role="button"]';

/** The nearest ancestor that can actually scroll, if any. */
function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let n = el; n; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}

export function installTapRecognizer(root: HTMLElement | Document = document): void {
  let target: HTMLElement | null = null;
  let pane: HTMLElement | null = null;
  let paneTop = 0;
  let startX = 0;
  let startY = 0;
  let startAt = 0;
  let lastX = 0;
  let lastY = 0;
  let sentAt = 0;
  let sentOn: EventTarget | null = null;

  const begin = (e: PointerEvent) => {
    // Touch and pen only: a mouse that drags is selecting, not tapping.
    if (e.pointerType === 'mouse' || !e.isPrimary) { target = null; return; }
    const hit = (e.target as HTMLElement | null)?.closest?.(SELECTOR);
    target = hit instanceof HTMLElement && !hit.hasAttribute('disabled') ? hit : null;
    pane = scroller(target);
    paneTop = pane ? pane.scrollTop : 0;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    startAt = e.timeStamp;
  };

  // Tracked past the cancel too: the browser stops sending pointer moves once
  // it owns the gesture, but the touch stream keeps reporting where the finger
  // actually went, and that distance is what separates a drift from a drag.
  const track = (x: number, y: number) => { lastX = x; lastY = y; };

  /**
   * The browser gave up on this press; decide whether it was a tap.
   *
   * Not immediately. The cancel arrives *early* - as soon as the gesture
   * looks like a pan, well before the pane has moved and while the finger has
   * travelled only a fraction of its eventual distance. Deciding there reads
   * a scroll that has not started yet as a press that never moved, and fires
   * a button on every scroll. So the candidate is held and judged a moment
   * later, once the pane has had the chance to move and prove it was a scroll.
   */
  const SETTLE_MS = 90;

  const rescue = (e: PointerEvent) => {
    const hit = target;
    target = null;
    if (!hit || e.pointerType === 'mouse') return;
    if (e.timeStamp - startAt > TAP_MS) return;
    const heldPane = pane;
    const heldTop = paneTop;
    const at = e.timeStamp;
    window.setTimeout(() => {
      if (Math.hypot(lastX - startX, lastY - startY) > TAP_SLOP) return;
      // The pane moved: the player was scrolling and meant nothing by it.
      if (heldPane && Math.abs(heldPane.scrollTop - heldTop) > 1) return;
      // And the finger has to have stayed on what it started on.
      if (!hit.contains(document.elementFromPoint(lastX, lastY))) return;
      sentAt = at + SETTLE_MS;
      sentOn = hit;
      hit.click();
    }, SETTLE_MS);
  };

  root.addEventListener('pointerdown', begin as EventListener, { capture: true, passive: true });
  root.addEventListener('pointermove', ((e: PointerEvent) =>
    track(e.clientX, e.clientY)) as EventListener, { capture: true, passive: true });
  // Tracked past the cancel too: the browser stops sending pointer moves once
  // it owns the gesture, but the touch stream keeps reporting where the finger
  // went, and that distance is what separates a drift from a drag.
  root.addEventListener('touchmove', ((e: TouchEvent) => {
    const t = e.touches[0];
    if (t) track(t.clientX, t.clientY);
  }) as EventListener, { capture: true, passive: true });
  root.addEventListener('pointercancel', rescue as EventListener, { capture: true, passive: true });
  // A clean lift needs no rescue - the browser sends the click itself - but
  // clearing the press here keeps a later cancel from acting on a stale one.
  root.addEventListener('pointerup', () => { target = null; }, { capture: true, passive: true });

  root.addEventListener('click', (ev) => {
    if (ev.target === sentOn && ev.timeStamp - sentAt < GUARD_MS && ev.isTrusted) {
      ev.stopPropagation();
      ev.preventDefault();
    }
  }, { capture: true });
}
