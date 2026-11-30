// Starts the app: loads the dropdown values, wires the top bar and routes
// #/buyer, #/seller, #/ops and #/map (optionally #/view/section) to a view.
import { api } from './api.js';
import { initSqlPanel } from './sqlpanel.js';
import { h, mount, toast, loading, fmtDate, attempt } from './ui.js';
import * as buyer from './views/buyer.js';
import * as seller from './views/seller.js';
import * as ops from './views/ops.js';
import * as map from './views/map.js';

const VIEWS = { buyer, seller, ops, map };

// Remembers the chosen customer / supplier between visits.
const saved = (() => { try { return JSON.parse(localStorage.getItem('pt-state') || '{}'); } catch { return {}; } })();
export const state = {
  customerID: saved.customerID || null,
  supplierID: saved.supplierID || null,
  cart: {},                       // productID -> { product, quantity } (current customer only)
  lookups: null,
};
export function saveState() {
  try { localStorage.setItem('pt-state', JSON.stringify({ customerID: state.customerID, supplierID: state.supplierID })); } catch { /* storage unavailable */ }
}

export function go(view, section) {
  const hash = `#/${view}${section ? `/${section}` : ''}`;
  if (location.hash === hash) route();      // same page: render it again with fresh data
  else location.hash = hash;
}

function parseHash() {
  const [, view = 'buyer', section = '', ...rest] = location.hash.split('/');
  return { view: VIEWS[view] ? view : 'buyer', section, arg: rest.join('/') };
}

async function route() {
  const { view, section, arg } = parseHash();
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  const app = document.getElementById('app');
  mount(app, loading());
  try {
    await VIEWS[view].render(app, { section, arg, state, go, saveState });
  } catch (err) {
    mount(app, h('div', { class: 'card pad' }, h('h2', {}, 'Something went wrong'), h('p', {}, err.message)));
  }
}

async function start() {
  initSqlPanel();
  document.getElementById('resetBtn').onclick = async (e) => {
    if (!confirm('Reload the database from the dump? Everything changed in this demo will be undone.')) return;
    const done = await attempt(() => api.post('/api/reset', {}, 'Reset demo data'), e.currentTarget);
    if (done) { state.cart = {}; toast('Database reloaded from the dump.'); route(); }
  };
  try {
    state.lookups = await api.get('/api/lookups', 'Load dropdown values');
    document.getElementById('today').textContent = `Today: ${fmtDate(state.lookups.today)}`;
  } catch (err) {
    mount(document.getElementById('app'), h('div', { class: 'card pad' },
      h('h2', {}, 'Cannot load the app'), h('p', {}, err.message),
      h('p', { class: 'muted' }, 'Check that MySQL is running and the database was loaded (npm run reset-db).')));
    return;
  }
  window.addEventListener('hashchange', route);
  route();
}

start();
