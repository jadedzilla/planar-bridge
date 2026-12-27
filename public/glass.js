// Liquid Glass, drawn by glascii (vendor/glascii.js): light bends at the rim of
// each panel. A panel's lens is an empty layer behind its content, so nothing
// here touches the content itself. If this file or the library doesn't load,
// or the device asks for solid panels, app.css draws plain glass instead.
//
// Panels that sit on the playmat bend a picture of the playmat. That works in
// every browser and costs nothing while a card is dragged. Panels that open over
// cards need what is really behind them: Chrome and Edge bend it, Safari (every
// browser on iPad) blurs it and lights the edge.
import { mountGlassLens } from '/vendor/glascii.js';

const ON_MAT = '.nav, .nav .glass, .seat, .mylife, #myArea .zones, .play, .decks';
const OVER_CARDS = '.focus-area > .mat, .tv-cell > .mat, .sheet-wrap';
const THIN = { refraction: 0.7, depth: 12, dispersion: 0.15, frost: 6, lightIntensity: 0.4, saturation: 1.1 };
const THICK = { ...THIN, frost: 40 };

const wall = document.getElementById('wall');
// ?glass=safari draws the panels over cards as Safari does, to test in another browser
const like = new URLSearchParams(location.search).get('glass');
const solid = ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)'].map((q) => matchMedia(q));
const lenses = new Map(); // panel -> { lens, layer }

function unmount(el) {
  const { lens, layer } = lenses.get(el);
  lens.dispose();
  layer.remove();
  el.classList.remove('lensed');
  lenses.delete(el);
}

function mount(el) {
  const onMat = el.matches(ON_MAT);
  const layer = document.createElement('span');
  layer.className = 'lens';
  layer.setAttribute('aria-hidden', 'true');
  layer.append(document.createElement('i')); // the tint that text sits on
  el.prepend(layer);
  const lens = mountGlassLens(layer, {
    ...(onMat && !el.matches('.play, .decks') ? THIN : THICK),
    tint: null,
    sliceMaps: true,
    ...(onMat ? { renderer: 'backdrop', backdrop: wall } : like === 'safari' ? { renderer: 'safari' } : {}),
    onBakeError: () => lenses.has(el) && unmount(el),
  });
  lenses.set(el, { lens, layer });
  el.classList.add('lensed');
}

function sync() {
  const off = document.documentElement.classList.contains('solid') || solid.some((q) => q.matches);
  for (const el of [...lenses.keys()]) if (off || !el.isConnected) unmount(el);
  if (off) return;
  for (const el of document.querySelectorAll(`${ON_MAT}, ${OVER_CARDS}`)) if (!lenses.has(el)) mount(el);
}

// The home screen scrolls over the playmat
let queued = false;
addEventListener('scroll', () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; for (const { lens } of lenses.values()) lens.syncBackdrop(); });
}, { passive: true });

for (const q of solid) q.addEventListener('change', sync);
new MutationObserver(sync).observe(document.documentElement, { attributeFilter: ['class'] });
window.syncGlass = sync; // app.js calls this after drawing the table
// While a card is dragged, panels over cards only blur, so that it moves smoothly
let dragged = false;
new MutationObserver(() => {
  const now = Boolean(document.querySelector('.dragging-src'));
  if (now === dragged) return;
  dragged = now;
  for (const [el, { lens }] of lenses) if (!el.matches(ON_MAT)) lens.setMotion(now ? 'frost' : null);
}).observe(document.getElementById('table'), { subtree: true, attributeFilter: ['class'] });
sync();
