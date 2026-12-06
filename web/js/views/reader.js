// The open conversation: its messages, newest first. Read messages are
// folded to one line; the HTML of a message is shown in a frame without
// scripts, its remote images blocked until asked for.

import { api } from '../api.js';
import { h, icon } from '../dom.js';
import { openMenu } from '/kit/js/overlay.js';
import { fileSize, formatAddresses, longDate, personName, renderText } from '../format.js';

/** Card of a message, kept between renders so frames are not reloaded. */
function card(app, r, m) {
  let c = r.cards.get(m.id);
  if (c) return c;
  c = { m, full: null, error: '', showImages: false, textMode: false, el: null, body: null, loading: false };
  // On an unfolded message the sender and recipients can be selected and
  // copied: a click on them does not fold it.
  const head = h('div', {
    class: 'message-head',
    onclick: (e) => {
      if (!c.el.classList.contains('collapsed') && e.target.closest('.message-from, .message-to')) return;
      app.toggleMessage(c.m.id);
    },
  });
  c.body = h('div', { class: 'message-body' });
  c.el = h('article', { class: 'message-card', dataset: { id: m.id } }, head, c.body);
  c.head = head;
  r.cards.set(m.id, c);
  return c;
}

function renderHead(app, c, expanded) {
  const { m } = c;
  // Rebuilt only when it changes, or a selection in it would be lost.
  const key = JSON.stringify([expanded, m.from, m.to, m.cc, m.snippet, m.draft, m.attachments, m.flagged, m.date]);
  if (c.headKey === key) return;
  c.headKey = key;
  // Folded, the names; unfolded, the addresses in full.
  const people = (list) => (expanded ? formatAddresses(list) : list.map(personName).join(', '));
  c.head.replaceChildren(
    h('div', { class: 'message-who' },
      h('div', { class: 'message-from' },
        h('strong', null, personName(m.from) || '(unknown sender)'),
        m.from.name ? h('span', { class: 'message-address' }, m.from.address) : null),
      h('div', { class: 'message-to', title: formatAddresses([...m.to, ...m.cc]) },
        m.to.length ? `To ${people(m.to)}` : '',
        m.cc.length ? ` · Cc ${people(m.cc)}` : ''),
      h('div', { class: 'message-snippet' }, m.snippet || '')),
    h('div', { class: 'message-meta' },
      m.draft ? h('span', { class: 'draft-label' }, 'Draft') : null,
      m.attachments ? icon('paperclip') : null,
      m.flagged ? icon('star') : null,
      h('span', { title: new Date(m.date).toLocaleString() }, longDate(m.date))));
}

/**
 * Sizes a mail frame to its content, and keeps keys working inside it.
 * Mail laid out wider than the frame (a 600 pixel table on a phone) is
 * scaled down to fit, as phone mail apps do.
 */
function fitFrame(app, frame) {
  frame.addEventListener('load', () => {
    let doc;
    try {
      doc = frame.contentDocument;
    } catch {
      return;
    }
    if (!doc?.body) return;
    let width = 0;
    const fit = () => {
      const w = frame.clientWidth;
      if (w && w !== width) {
        width = w;
        doc.body.style.zoom = '';
        const natural = doc.documentElement.scrollWidth;
        if (natural > w + 1) doc.body.style.zoom = String(w / natural);
      }
      // What still overflows is cut: a sideways scroll in the frame would
      // take the swipe back.
      doc.documentElement.style.overflowX = 'hidden';
      frame.style.height = `${Math.max(60, Math.ceil(doc.documentElement.scrollHeight))}px`;
    };
    fit();
    try {
      new ResizeObserver(fit).observe(doc.body);
      new ResizeObserver(fit).observe(frame);
    } catch { /* fitted once */ }
    // Images arriving later change the height.
    for (const img of doc.images) img.addEventListener('load', fit);
    doc.addEventListener('keydown', (e) => app.handleKey(e));
  });
}

function imagesBanner(app, c) {
  const { full } = c;
  if (!full.html || c.textMode || !full.remote_images || full.images_allowed || c.showImages) return null;
  return h('div', { class: 'images-banner' },
    icon('image'),
    h('span', null, 'Remote images are hidden: they tell the sender when you read.'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'button', onclick: () => app.showImages(c.m.id) }, 'Show images ', h('kbd', null, 'i')),
    h('button', {
      type: 'button', class: 'button ghost', title: `Always show the images of ${c.m.from.address}`,
      onclick: () => app.showImages(c.m.id, true),
    }, h('span', { class: 'button-text' }, `Always for ${personName(c.m.from)}`)));
}

function attachments(app, c) {
  const parts = c.full?.parts || [];
  if (!parts.length) return null;
  return h('div', { class: 'attachments' }, parts.map((p) => h('span', { class: 'attachment' },
    icon('paperclip'),
    h('a', { class: 'attachment-name', href: api.partURL(c.m.id, p.index), target: '_blank', rel: 'noopener', title: `Open ${p.filename}` }, p.filename),
    h('span', { class: 'attachment-size' }, fileSize(p.size)),
    h('a', { class: 'icon-button', href: api.partURL(c.m.id, p.index, true), download: p.filename, title: 'Download' }, icon('download')))));
}

/** (Re)builds the body of a card. */
export function renderBody(app, c) {
  if (c.error) {
    c.body.replaceChildren(h('div', { class: 'message-error' }, c.error));
    return;
  }
  if (!c.full) {
    c.body.replaceChildren(h('div', { class: 'message-loading' }, 'Loading…'));
    return;
  }
  const { full } = c;
  let content;
  if (full.html && !c.textMode) {
    content = h('iframe', {
      class: 'mail-frame',
      title: 'Message',
      src: api.htmlURL(c.m.id, c.showImages),
      attrs: { sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' },
    });
    fitFrame(app, content);
  } else {
    content = renderText(full.text);
  }
  c.body.replaceChildren(...[
    imagesBanner(app, c),
    content,
    attachments(app, c),
    c.m.draft
      ? h('div', { class: 'reply-bar', style: { padding: '12px 0 0' } },
        h('button', { type: 'button', class: 'button primary', onclick: () => app.editDraft(c.m.id) }, icon('edit'), 'Edit draft'))
      : null,
    full.html ? h('button', { type: 'button', class: 'body-switch', onclick: () => app.toggleTextMode(c.m.id) },
      c.textMode ? 'Show formatted message' : 'Show plain text', ' ', h('kbd', null, 't')) : null,
  ].filter(Boolean));
}

export async function loadBody(app, c) {
  if (c.full || c.loading) return;
  c.loading = true;
  renderBody(app, c);
  try {
    c.full = await api.message(c.m.id);
    c.error = '';
  } catch (err) {
    c.error = err.message;
  } finally {
    c.loading = false;
  }
  renderBody(app, c);
}

function actionButton(label, iconName, key, run, { on = false, optional = false, desktop = false } = {}) {
  return h('button', {
    type: 'button', class: ['icon-button', on && 'on', optional && 'optional', desktop && 'desktop-only'], title: `${label} (${key})`, attrs: { 'aria-label': label }, onclick: run,
  }, icon(iconName));
}

export function renderReader(app) {
  const el = document.getElementById('reader');
  const r = app.state.reader;
  if (!r) {
    el.replaceChildren(h('div', { class: 'reader-empty' },
      icon('mail'),
      h('p', null, 'No conversation open.'),
      // The keys are for a keyboard: no hint on a phone (the kit hides .key-hint there).
      h('p', { class: 'key-hint' }, h('kbd', null, 'j'), ' ', h('kbd', null, 'k'), ' to move.')));
    return;
  }
  const latest = r.messages[0];
  const starred = r.messages.some((m) => m.flagged);
  const unread = r.messages.some((m) => !m.seen);
  const role = r.view;
  const header = h('header', { class: 'reader-header' },
    h('button', { type: 'button', class: 'icon-button back-button', title: 'Back', onclick: () => app.closeReader() }, icon('arrowLeft')),
    h('h2', { class: 'reader-subject' }, r.subject || '(no subject)'),
    h('div', { class: 'reader-actions' },
      role === 'inbox' ? actionButton('Done', 'done', 'A', () => app.act('done'), { desktop: true }) : actionButton('Move to inbox', 'inbox', 'I', () => app.act('inbox'), { desktop: true }),
      role === 'trash' ? null : actionButton('Trash', 'trash', 'd', () => app.act('trash'), { desktop: true }),
      actionButton(unread ? 'Mark as read' : 'Mark as unread', unread ? 'mailOpen' : 'mail', 'u', () => app.act(unread ? 'read' : 'unread'), { optional: true }),
      actionButton(starred ? 'Unstar' : 'Star', 'star', 's', () => app.act(starred ? 'unstar' : 'star'), { on: starred }),
      actionButton('Move to…', 'folder', 'm', () => app.openMoveMenu(), { optional: true }),
      // On a phone, the actions that do not fit the header.
      h('button', {
        type: 'button', class: 'icon-button more-actions', title: 'More', attrs: { 'aria-label': 'More actions' },
        onclick: (e) => openMenu(e.currentTarget, [
          { label: unread ? 'Mark as read' : 'Mark as unread', icon: unread ? 'mailOpen' : 'mail', run: () => app.act(unread ? 'read' : 'unread') },
          { label: 'Move to…', icon: 'folder', run: () => app.openMoveMenu() },
          ...(latest && !latest.draft ? ['separator',
            { label: 'Reply', icon: 'reply', run: () => app.reply('reply') },
            { label: 'Reply all', icon: 'replyAll', run: () => app.reply('all') },
            { label: 'Forward', icon: 'forward', run: () => app.reply('forward') }] : []),
        ], { title: r.subject || '(no subject)' }),
      }, icon('more'))));

  // The list stays in the page between renders, and a card moves only when
  // out of place: taking a frame out of the page reloads it.
  r.list ??= h('div', { class: 'thread-messages' });
  const { list } = r;
  r.messages.forEach((m, i) => {
    const c = card(app, r, m);
    c.m = m;
    const expanded = r.expanded.has(m.id);
    renderHead(app, c, expanded);
    c.el.classList.toggle('collapsed', !expanded);
    c.el.classList.toggle('focused', i === r.focused);
    if (expanded) {
      if (!c.full && !c.loading && !c.error) loadBody(app, c);
      else if (!c.body.firstChild) renderBody(app, c);
    }
    const at = list.children[i];
    if (at !== c.el) list.insertBefore(c.el, at || null);
  });
  while (list.children.length > r.messages.length) list.lastElementChild.remove();

  const replyBar = latest && !latest.draft ? h('div', { class: ['reply-bar', 'thread-replies'] },
    h('button', { type: 'button', class: 'button', onclick: () => app.reply('reply') }, icon('reply'), 'Reply ', h('kbd', null, 'r')),
    h('button', { type: 'button', class: 'button', onclick: () => app.reply('all') }, icon('replyAll'), 'Reply all ', h('kbd', null, 'R')),
    h('button', { type: 'button', class: 'button', onclick: () => app.reply('forward') }, icon('forward'), 'Forward ', h('kbd', null, 'f'))) : null;

  // On a phone the subject heads the conversation, where it has room, and
  // the header keeps the actions only.
  const title = h('h1', { class: 'reader-title' }, r.subject || '(no subject)');
  const foot = replyBar || document.createTextNode('');
  // Phones: the main actions at the bottom, within thumb reach (the header
  // keeps the star and more). Back is the swipe from the edge, too.
  const bar = h('nav', { class: 'reader-bar', attrs: { 'aria-label': 'Conversation actions' } },
    role === 'inbox'
      ? h('button', { type: 'button', class: 'button', onclick: () => app.act('done') }, icon('done'), 'Archive')
      : h('button', { type: 'button', class: 'button', onclick: () => app.act('inbox') }, icon('inbox'), 'Inbox'),
    role === 'trash' ? null : h('button', { type: 'button', class: 'button danger-text', onclick: () => app.act('trash') }, icon('trash'), 'Delete'),
    h('button', { type: 'button', class: 'button', onclick: () => app.closeReader() }, icon('arrowLeft'), 'Back'));
  if (list.parentNode === el) {
    r.header.replaceWith(header);
    r.title.replaceWith(title);
    r.foot.replaceWith(foot);
    r.bar.replaceWith(bar);
  } else {
    el.replaceChildren(header, title, foot, list, bar);
  }
  Object.assign(r, { header, title, foot, bar });
}

/** Scrolls the focused message into view. */
export function scrollToFocused(app) {
  const r = app.state.reader;
  const m = r?.messages[r.focused];
  if (!m) return;
  r.cards.get(m.id)?.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
