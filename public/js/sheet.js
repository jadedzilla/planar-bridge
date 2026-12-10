// The sheet: a panel that slides up from the bottom for menus, deck import,
// pile browsing and settings. One at a time.

import { $ } from './util.js';

let current = null;

export function openSheet(kind, render, { wide = false, onClose, live = true } = {}) {
  const wrap = $('#sheetWrap');
  const sheet = $('#sheet');
  if (current?.onClose) current.onClose();
  current = { kind, render, onClose, live };
  delete sheet.dataset.built;
  sheet.classList.toggle('wide', wide);
  sheet.scrollTop = 0;
  render(sheet);
  if (wrap.hidden) {
    wrap.hidden = false;
    wrap.classList.remove('open');
    void wrap.offsetWidth;
  }
  wrap.classList.add('open');
}

// `fromTable`: the table changed. Sheets that don't show the table (deck
// import, settings) keep what's being typed into them.
export function refreshSheet(fromTable = false) {
  if (current && (!fromTable || current.live)) current.render($('#sheet'));
}

export function closeSheet() {
  const wrap = $('#sheetWrap');
  if (!current) return;
  const was = current;
  current = null;
  was.onClose?.();
  wrap.classList.remove('open');
  setTimeout(() => { if (!current) { wrap.hidden = true; $('#sheet').replaceChildren(); } }, 260);
}

export const sheetKind = () => current?.kind || null;

export function initSheet() {
  const wrap = $('#sheetWrap');
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) closeSheet(); });
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
}
