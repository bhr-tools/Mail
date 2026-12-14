// The list of conversations of a folder or a search.

import { h, icon } from '../dom.js';
import { personName, shortDate } from '../format.js';
import { deferWhileSwiping, swipeable } from '/kit/js/swipe.js';
import { deferWhileDragging } from '/kit/js/drag.js';

export const threadKey = (t) => `${t.account}\u0000${t.thread}`;

function people(app, t, inSearch) {
  const { role } = app.state.view;
  // In sent mail and drafts, who it was written to matters.
  if (!inSearch && (role === 'sent' || role === 'drafts')) {
    const to = t.latest.to.map(personName).join(', ');
    return to ? `To: ${to}` : '(no recipient)';
  }
  return t.people.length ? t.people.join(', ') : personName(t.latest.from);
}

/** What a row shows: the people, the subject, the snippet and the date. */
export function rowContent(app, t, { showAccount = false, inSearch = !!app.state.search } = {}) {
  const account = app.accountOf(t.account);
  return [
    h('span', { class: 'unread-dot' }),
    h('div', { class: 'row-top' },
      h('span', { class: 'row-from' }, people(app, t, inSearch)),
      t.count > 1 ? h('span', { class: 'row-count' }, t.count) : null),
    h('span', { class: 'row-date', title: new Date(t.date).toLocaleString() }, shortDate(t.date)),
    h('div', { class: 'row-subject' },
      showAccount && account ? h('span', { class: ['account-tag', `acc-${app.colorOf(t.account)}`] }, account.name) : null,
      h('span', { class: 'row-subject-text' }, t.latest.subject || '(no subject)'),
      h('span', { class: 'row-icons' },
        t.attachments ? icon('paperclip') : null,
        t.flagged ? icon('star') : null)),
    h('div', { class: 'row-snippet' }, t.latest.snippet || ' '),
  ];
}

function row(app, t, index) {
  const key = threadKey(t);
  const { cursor, selected, open } = app.state;
  const showAccount = app.state.accounts.length > 1 && !!app.state.search;
  const el = h('div', {
    class: ['thread-row', t.unread > 0 && 'unread', index === cursor && 'cursor', selected.has(key) && 'selected', open === key && 'open'],
    attrs: { role: 'option', 'aria-selected': String(index === cursor) },
    dataset: { index, key },
    onclick: (e) => {
      if (app.state.selecting) {
        app.toggleRow(index);
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        app.setCursor(index);
        app.toggleSelect();
        return;
      }
      app.setCursor(index);
      app.openCursor();
    },
    oncontextmenu: (e) => app.threadMenu(e, t, index),
  }, ...rowContent(app, t, { showAccount }));
  // On a phone: swipe left to delete (the goal: empty the inbox in one
  // gesture; in the trash it brings the conversation back to the inbox),
  // right to move; a long press selects it (then a tap selects others).
  const role = app.roleOf(t);
  return swipeable(el, {
    left: role === 'trash'
      ? { label: 'Inbox', icon: 'inbox', away: true, run: () => app.act('inbox', { list: [t] }) }
      : { label: 'Delete', icon: 'trash', className: 'danger', away: true, run: () => app.act('trash', { list: [t] }) },
    right: { label: 'Move', icon: 'folder', className: 'move', run: () => app.openMoveMenu([t]) },
    hold: () => app.holdRow(index),
  });
}

export function renderList(app) {
  if (deferWhileSwiping(() => renderList(app)) || deferWhileDragging(() => renderList(app))) return;
  const el = document.getElementById('thread-list');
  const { threads, loading, more, search, loadError } = app.state;
  if (!threads.length) {
    el.replaceChildren(loadError && !loading ? h('div', { class: 'list-empty' },
      h('p', null, 'Could not load the list.'),
      h('p', { class: 'list-empty-detail' }, loadError),
      h('button', { type: 'button', class: 'button primary', onclick: () => app.loadThreads() }, 'Retry'))
      : h('div', { class: 'list-empty' },
        h('p', null, loading ? 'Loading…' : search ? 'No conversation matches.' : app.emptyText()),
        !loading && !search ? app.emptyAction() : null));
  } else {
    el.replaceChildren(...threads.map((t, i) => row(app, t, i)));
  }
  if (more) {
    el.append(h('button', { type: 'button', class: 'list-more', onclick: () => app.loadMore() }, 'Load more'));
  }
  if (search?.query) {
    el.append(h('button', { type: 'button', class: 'list-more', onclick: () => app.searchServer() },
      icon('search'), ' Search older mail on the servers'));
  }
  scrollToCursor(app);  app.renderSelectionBar();
}

export function scrollToCursor(app) {
  const el = document.querySelector(`#thread-list .thread-row[data-index="${app.state.cursor}"]`);
  el?.scrollIntoView({ block: 'nearest' });
}

/** Updates the highlighted rows without rebuilding the list. */
export function updateRows(app) {
  const { cursor, selected, open, threads } = app.state;
  for (const el of document.querySelectorAll('#thread-list .thread-row')) {
    const i = Number(el.dataset.index);
    const t = threads[i];
    if (!t) continue;
    const key = threadKey(t);
    el.classList.toggle('cursor', i === cursor);
    el.classList.toggle('selected', selected.has(key));
    el.classList.toggle('open', open === key);
    el.classList.toggle('unread', t.unread > 0);
    el.setAttribute('aria-selected', String(i === cursor));
  }
  scrollToCursor(app);  app.renderSelectionBar();
}
