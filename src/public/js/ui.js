// Small helpers for building the pages without a framework.

// h('div', { class: 'card', onclick: fn }, child, 'text', ...) -> element
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function mount(parent, ...children) {
  parent.replaceChildren(...children.flat().filter(Boolean));
  return parent;
}

// ---- formatting --------------------------------------------------------
const moneyFmt = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
export const money = (n) => (n === null || n === undefined ? '–' : moneyFmt.format(n));
export const num = (n) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('en-CA'));
export function fmtDate(d) {
  if (!d) return '–';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
}
export function fmtDateTime(d) {
  if (!d) return '–';
  return `${fmtDate(d)} ${d.slice(11, 16)}`;
}
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

const STATUS_CLASS = {
  Processing: 'amber', Shipped: 'blue', Delivered: 'green', Refunded: 'gray', 'Partly refunded': 'gray',
  Active: 'green', Inactive: 'gray', Factory: 'red', Warehouse: 'blue', Late: 'red', 'On time': 'green',
};
export function badge(text, cls) {
  return h('span', { class: `badge ${cls || STATUS_CLASS[text] || ''}` }, text);
}

// ---- notifications -----------------------------------------------------
export function toast(message, kind = 'ok') {
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
  document.getElementById('toasts').append(el);
  const ms = kind === 'error' || message.length > 120 ? 7000 : 3500;
  setTimeout(() => el.classList.add('leaving'), ms);
  setTimeout(() => el.remove(), ms + 400);
}

// Runs an async action, shows its error as a toast, never throws.
export async function attempt(fn, button) {
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (err) {
    toast(err.message, 'error');
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

// ---- layout pieces -----------------------------------------------------
export function card(title, ...body) {
  return h('section', { class: 'card' },
    title ? h('div', { class: 'card-head' }, typeof title === 'string' ? h('h2', {}, title) : title) : null,
    h('div', { class: 'card-body' }, ...body));
}

export function cardHead(title, subtitle, ...actions) {
  return h('div', { class: 'card-head-inner' },
    h('div', {}, h('h2', {}, title), subtitle ? h('p', { class: 'muted small' }, subtitle) : null),
    h('div', { class: 'row gap-s' }, ...actions));
}

export function loading(text = 'Loading…') {
  return h('div', { class: 'loading' }, h('span', { class: 'spinner' }), text);
}

export function empty(text) {
  return h('div', { class: 'empty' }, text);
}

export function stat(label, value, hint) {
  return h('div', { class: 'stat' },
    h('div', { class: 'stat-label' }, label),
    h('div', { class: 'stat-value' }, value),
    hint ? h('div', { class: 'stat-hint' }, hint) : null);
}

// ---- forms -------------------------------------------------------------
export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input,
    hint ? h('span', { class: 'field-hint' }, hint) : null);
}

export function input(attrs = {}) {
  return h('input', { class: 'input', ...attrs });
}

export function select(options, attrs = {}) {
  const el = h('select', { class: 'input', ...attrs });
  for (const o of options) {
    const opt = typeof o === 'object' ? o : { value: o, label: o };
    el.append(h('option', { value: opt.value, selected: opt.selected }, opt.label));
  }
  return el;
}

export function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

// ---- tables ------------------------------------------------------------
// columns: [{ label, key | render(row), class, align }]
export function table(columns, rows, { emptyText = 'Nothing to show.', rowClass, onRow, maxHeight } = {}) {
  if (!rows || !rows.length) return empty(emptyText);
  const thead = h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.align === 'right' ? 'right' : '' }, c.label))));
  const tbody = h('tbody', {}, rows.map((r) => h('tr', {
    class: [rowClass ? rowClass(r) : '', onRow ? 'clickable' : ''].join(' '),
    onclick: onRow ? () => onRow(r) : null,
  }, columns.map((c) => {
    const v = c.render ? c.render(r) : r[c.key];
    return h('td', { class: [c.align === 'right' ? 'right' : '', c.class || ''].join(' ') }, v ?? '–');
  }))));
  return h('div', { class: 'table-wrap', style: maxHeight ? { maxHeight } : null }, h('table', { class: 'table' }, thead, tbody));
}

// ---- charts ------------------------------------------------------------
// A simple vertical bar chart drawn with SVG.
export function barChart(rows, { label, value, format = num, height = 160, color = 'var(--accent)' }) {
  if (!rows.length) return empty('No data for this range.');
  const max = Math.max(...rows.map(value), 1);
  const w = 100 / rows.length;
  const svg = `
    <svg viewBox="0 0 100 ${height}" preserveAspectRatio="none" class="bars" role="img">
      ${rows.map((r, i) => {
        const bh = (value(r) / max) * (height - 4);
        return `<rect x="${i * w + w * 0.14}" y="${height - bh}" width="${w * 0.72}" height="${bh}" rx="0.6" fill="${color}">
                  <title>${label(r)}: ${format(value(r))}</title></rect>`;
      }).join('')}
    </svg>`;
  const step = Math.ceil(rows.length / 8);
  return h('div', { class: 'chart' },
    h('div', { class: 'chart-max muted small' }, `highest: ${format(max)}`),
    h('div', { class: 'chart-plot', style: { height: `${height}px` }, html: svg }),
    h('div', { class: 'chart-axis' }, rows.map((r, i) => h('span', { style: { width: `${w}%` } }, i % step === 0 ? label(r) : ''))));
}

// Horizontal bars for ranked lists.
export function rankBars(rows, { label, value, format = num, color = 'var(--accent)' }) {
  if (!rows.length) return empty('No data.');
  const max = Math.max(...rows.map(value), 1);
  return h('div', { class: 'rank' }, rows.map((r) => h('div', { class: 'rank-row' },
    h('div', { class: 'rank-label' }, label(r)),
    h('div', { class: 'rank-track' }, h('div', { class: 'rank-bar', style: { width: `${(value(r) / max) * 100}%`, background: color } })),
    h('div', { class: 'rank-value' }, format(value(r))))));
}

// ---- section switcher used inside each view ----------------------------
// sections: [{ id, label, render(container) }]
export function sectionNav(sections, current, onPick) {
  return h('nav', { class: 'subnav' }, sections.map((s, i) => h('button', {
    class: `subnav-item ${s.id === current ? 'active' : ''}`,
    onclick: () => onPick(s.id),
  }, h('span', { class: 'subnav-num' }, String(i + 1)), h('span', {}, s.label))));
}

// ---- searchable picker for people (customers, suppliers) ---------------
export function picker({ placeholder, load, describe, onPick, current }) {
  const box = h('div', { class: 'picker' });
  const inputEl = input({ placeholder, type: 'search', 'aria-label': placeholder });
  const list = h('div', { class: 'picker-list' });
  let timer;
  async function refresh() {
    const rows = await attempt(() => load(inputEl.value.trim()));
    if (!rows) return;
    mount(list, rows.length ? rows.map((r) => {
      const d = describe(r);
      return h('button', { class: `picker-item ${current && current === d.id ? 'active' : ''}`, onclick: () => onPick(r) },
        h('span', { class: 'picker-title' }, d.title), h('span', { class: 'picker-sub muted small' }, d.sub));
    }) : empty('No matches.'));
  }
  inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 220); });
  box.append(inputEl, list);
  refresh();
  return box;
}
