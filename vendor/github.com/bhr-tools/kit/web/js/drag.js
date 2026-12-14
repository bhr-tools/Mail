// Dragging rows, with the mouse or (after a long press) a finger:
//   sortable()  reorders a list, the way Todoist does: the dragged row (and
//               the rows that move with it) leaves the list while it is
//               dragged, its title follows the pointer, and where it lands is
//               one line in the gap between two rows (never an outline on
//               the rows); pulling right or left picks the nesting depth when
//               the list nests;
//   draggable() drops a row on a target (a folder, a project, a box), which
//               lights up while the row is over it.
//   dragTo()    drags one row anywhere on the page; the app says where it
//               lands (a line, a target or both).
// sortable() takes targets too: a task dragged onto a sidebar project.
// Built on pointer.js (follow) and dropgaps.js. Styles: css/gestures.css.

import { h } from './dom.js';
import { follow } from './pointer.js';
import { listGaps, nearestGap, pickDepth, resolveDrop } from './dropgaps.js';

let line = null;
let ghost = null;
let dragging = false;
let deferred = null;
const EDGE = 60; // px from the edge of a scroll area that starts the auto-scroll

/**
 * True while a row is dragged: `render` then runs once it is dropped, so
 * that a list drawn again (a sync) does not pull the row from under the
 * pointer.
 */
export function deferWhileDragging(render) {
  if (!dragging) return false;
  deferred = render;
  return true;
}

function showLine(pos) {
  line ??= document.body.appendChild(h('div', { class: 'drop-line', hidden: true }));
  line.hidden = !pos;
  if (pos) Object.assign(line.style, { top: `${pos.y}px`, left: `${pos.left}px`, width: `${Math.max(0, pos.width)}px` });
}

function showGhost(label, point) {
  if (!label) return;
  ghost ??= document.body.appendChild(h('div', { class: 'drag-ghost' }));
  ghost.textContent = label;
  ghost.hidden = !point;
  if (point) ghost.style.transform = `translate(${point.x + 12}px, ${point.y + 12}px)`;
}

/** The drop target under a point: { el, key } from targets(), or null. */
function targetAt(targets, point, dragged) {
  if (!targets) return null;
  for (const t of targets()) {
    if (t.key === dragged) continue;
    const r = t.el.getBoundingClientRect();
    if (point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom) return t;
  }
  return null;
}

function lightTarget(current, next) {
  if (current?.el !== next?.el) {
    current?.el.classList.remove('drop-target');
    next?.el.classList.add('drop-target');
  }
  return next;
}

/** Scrolls the area under the point when the point is near its top or bottom edge. */
function autoScroll(selector, p) {
  const area = selector && document.elementFromPoint(p.x, p.y)?.closest(selector);
  if (!area) return;
  const r = area.getBoundingClientRect();
  if (p.y < r.top + EDGE) area.scrollTop -= Math.ceil((r.top + EDGE - p.y) / 4);
  else if (p.y > r.bottom - EDGE) area.scrollTop += Math.ceil((p.y - r.bottom + EDGE) / 4);
}

/**
 * Starts dragging a row from a pointerdown. locate(point, previous) says
 * where it would land: { el } lights a target up, { line: { y, left, width } }
 * draws the line, or null; drop(place) runs on a drop that has a place.
 */
function drag(down, row, { label, locate, drop, onStart, onEnd, onClick, immediate, scroll, lifted = () => [row] }) {
  let place = null;
  let over = null;
  let last = null;
  // The rows that leave the list during the drag (a row dropped on a target
  // only: it stays in place, faded).
  let gone = [];
  const update = () => {
    place = locate(last, place);
    over = lightTarget(over, place?.el ? place : null);
    showLine(place?.line);
  };
  // A wheel or the auto-scroll moves the rows under a still pointer.
  const scrolled = () => last && update();
  follow(down, {
    onStart(p) {
      dragging = true;
      row.classList.add('dragging');
      gone = lifted();
      for (const r of gone) r.classList.add('drag-source');
      document.addEventListener('scroll', scrolled, true);
      onStart?.();
      showGhost(label?.(row), p);
    },
    onMove(p) {
      last = p;
      showGhost(label?.(row), p);
      autoScroll(scroll, p);
      update();
    },
    onEnd() {
      const target = place;
      cleanup();
      if (target) drop(target);
    },
    onCancel: cleanup,
    onClick: (p) => onClick?.(p),
    immediate,
  });
  function cleanup() {
    document.removeEventListener('scroll', scrolled, true);
    row.classList.remove('dragging');
    for (const r of gone) r.classList.remove('drag-source');
    gone = [];
    lightTarget(over, null);
    over = null;
    place = null;
    last = null;
    showLine(null);
    showGhost(label?.(row), null);
    dragging = false;
    onEnd?.();
    const render = deferred;
    deferred = null;
    render?.();
  }
}

/**
 * Makes the rows of `container` (children with data-key) reorderable.
 *   handle      selector of the part to grab (default: the whole row); on
 *               touch screens a handle drags at once (no long press): give
 *               it the class drag-handle, which stops it from scrolling
 *   indent      px per nesting level (0: a flat list)
 *   depthOf(row)  nesting depth of a row (default 0)
 *   hidden(key, row)  rows that move with the dragged one (its children):
 *               left out of the gaps
 *   targets()   [{ el, key }] other places to drop on (sidebar projects…)
 *   label(row)  text of the ghost under the pointer (none: no ghost)
 *   onMove({ key, index, depth, parentId, afterId, beforeId })
 *               dropped in a gap; index counts rows without the dragged one
 *   onDropOn({ key, target })
 */
export function sortable(container, { handle = null, indent = 0, depthOf = () => 0, hidden = () => false, targets, label, onMove, onDropOn }) {
  container.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    const row = down.target.closest('[data-key]');
    if (!row || row.parentElement !== container) return;
    if (handle && !down.target.closest(handle)) return;
    if (down.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = row.dataset.key;
    const startDepth = depthOf(row);
    let depth = startDepth;
    const gaps = (p) => {
      const rows = [...container.children]
        .filter((r) => r.dataset.key && r.dataset.key !== key && !hidden(key, r))
        .map((r) => {
          const b = r.getBoundingClientRect();
          return { id: r.dataset.key, depth: depthOf(r), top: b.top, bottom: b.bottom, left: b.left, width: b.width };
        });
      const box = container.getBoundingClientRect();
      const gap = nearestGap(listGaps(rows, box.top + 4), p.y);
      if (indent) depth = pickDepth(startDepth + (p.x - down.clientX) / indent, gap, depth);
      else depth = 0;
      const ref = rows[gap.index] || rows[gap.index - 1];
      const left = (ref?.left ?? box.left) + depth * indent + 6;
      return {
        line: { y: gap.y, left, width: (ref ? ref.left + ref.width : box.right) - left },
        result: { index: gap.index, depth, ...resolveDrop(rows, gap.index, depth) },
      };
    };
    const lifted = () => [row, ...[...container.children].filter((r) => r !== row && r.dataset.key && hidden(key, r))];
    drag(down, row, {
      label,
      lifted,
      immediate: !!handle,
      locate: (p) => {
        const target = targetAt(targets, p, key);
        return target ? { el: target.el, target } : gaps(p);
      },
      drop: (place) => (place.target ? onDropOn?.({ key, target: place.target }) : onMove?.({ key, ...place.result })),
    });
  });
}

/**
 * Lets the rows of `container` (children with data-key, or `rows` selector)
 * be dropped on targets: { targets(), label(row), onDropOn({ key, target }) }.
 * accept(down) may refuse a drag (no target on screen: the row keeps its
 * other gestures, a swipe for instance).
 */
export function draggable(container, { rows = '[data-key]', targets, label, onDropOn, accept = () => true }) {
  container.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || !accept(down)) return;
    const row = down.target.closest(rows);
    if (!row || !container.contains(row)) return;
    if (down.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = row.dataset.key;
    drag(down, row, {
      label,
      lifted: () => [],
      locate: (p) => {
        const target = targetAt(targets, p, key);
        return target && { el: target.el, target };
      },
      drop: (place) => onDropOn?.({ key, target: place.target }),
    });
  });
}

/**
 * Drags `row` from a pointerdown where the app finds the drop itself (a page
 * with several lists, days and a sidebar: GetDone). The listener on
 * pointerdown and what may be dragged are the app's.
 *   locate(point, previous)  { el?, line?: { y, left, width }, ... } or null:
 *               el lights up (class drop-target), line shows where the row
 *               lands; previous is the last answer (to keep a depth)
 *   drop(place) dropped on a place locate gave
 *   lifted()    rows that leave the list while dragged (default: the row)
 *   label(row)  text of the ghost under the pointer (none: no ghost)
 *   scroll      selector of the areas that scroll when the pointer nears
 *               their top or bottom edge
 *   onStart(), onEnd()  the drag started; it ended, dropped or cancelled
 *               (before drop)
 */
export function dragTo(down, row, { locate, drop, lifted, label, scroll, onStart, onEnd }) {
  drag(down, row, { locate, drop, lifted, label, scroll, onStart, onEnd });
}
