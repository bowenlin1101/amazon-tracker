// Operations view (staff and managers): reports, delivery performance,
// at-risk packages, fulfilling orders, deliveries, receiving stock, inventory.
import { api, qs } from '../api.js';
import {
  h, mount, money, num, fmtDate, fmtDateTime, badge, toast, attempt, card, cardHead, loading, empty,
  field, input, select, formData, table, sectionNav, barChart, rankBars, stat,
} from '../ui.js';

const SECTIONS = [
  { id: 'reports', label: 'Sales reports' },
  { id: 'delivery', label: 'Delivery performance' },
  { id: 'atrisk', label: 'At-risk packages' },
  { id: 'fulfil', label: 'Fulfil orders' },
  { id: 'deliveries', label: 'Record deliveries' },
  { id: 'receive', label: 'Receive stock' },
  { id: 'inventory', label: 'Warehouse inventory' },
];

let ctx;

export async function render(app, c) {
  ctx = c;
  const section = SECTIONS.some((s) => s.id === c.section) ? c.section : 'reports';
  const main = h('div', { class: 'main' });
  mount(app, h('div', { class: 'layout' },
    h('aside', { class: 'side' },
      h('div', { class: 'persona' }, h('div', { class: 'avatar' }, 'OP'),
        h('div', {}, h('div', { class: 'persona-name' }, 'Operations'), h('div', { class: 'muted small' }, 'Staff and managers'))),
      sectionNav(SECTIONS, section, (id) => ctx.go('ops', id))),
    main));
  await ({ reports, delivery, atrisk, fulfil, deliveries, receive, inventory })[section](main);
}

// ---------------------------------------------------------------- reports
function reports(main) {
  const L = ctx.state.lookups;
  const out = h('div', { class: 'main' }, loading());
  const form = h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); load(); } },
    field('From', input({ type: 'date', name: 'from', value: '2025-01-01' })),
    field('To', input({ type: 'date', name: 'to', value: L.today })),
    field('Region (province)', select([{ value: '', label: 'All of Canada' }, ...L.provinces], { name: 'province' })),
    h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Run reports')));

  async function load() {
    mount(out, loading('Running reports…'));
    const r = await attempt(() => api.get(`/api/ops/reports${qs(formData(form))}`, 'Sales reports'));
    if (!r) return mount(out, empty('Could not run the reports.'));
    const revenue = r.monthly.reduce((s, m) => s + m.revenue, 0);
    const orders = r.monthly.reduce((s, m) => s + m.orders, 0);
    mount(out,
      h('div', { class: 'stats' },
        stat('Revenue', money(revenue), 'net of refunds'),
        stat('Orders', num(orders)),
        stat('Average order value', money(orders ? revenue / orders : 0)),
        stat('Range', `${fmtDate(r.from)} – ${fmtDate(r.to)}`, r.province ? `province ${r.province}` : 'all provinces')),
      card('Total revenue per month', barChart(r.monthly, { label: (m) => m.month.slice(2), value: (m) => m.revenue, format: money })),
      h('div', { class: 'grid2' },
        card(cardHead('Average order value per province', 'Orders are totalled in a derived table, then averaged per province.'),
          table([
            { label: 'Province', key: 'province' },
            { label: 'Orders', align: 'right', render: (p) => num(p.orders) },
            { label: 'Revenue', align: 'right', render: (p) => money(p.revenue) },
            { label: 'Avg order', align: 'right', render: (p) => money(p.avgOrderValue) },
          ], r.byProvince)),
        card(cardHead('Best-selling product per category', 'Units >= ALL other products in the same category (WITH … ALL).'),
          table([
            { label: 'Category', key: 'category' },
            { label: 'Product', key: 'productName' },
            { label: 'Units', align: 'right', render: (b) => num(b.units) },
            { label: 'Revenue', align: 'right', render: (b) => money(b.revenue) },
          ], r.bestSellers))),
      h('div', { class: 'grid2' },
        card('Revenue per supplier (top 10)', rankBars(r.bySupplier, { label: (s) => s.supplierName, value: (s) => s.revenue, format: money })),
        card('Busiest warehouses (orders fulfilled)', rankBars(r.busiestWarehouses, { label: (w) => w.facilityName, value: (w) => w.ordersFulfilled, color: 'var(--blue)' }))));
  }
  mount(main, card(cardHead('Sales and performance reports', 'Summary tables combining orders, products, suppliers and warehouses. Filter by date range and region.'), form), out);
  load();
}

// ---------------------------------------------------------------- delivery
async function delivery(main) {
  mount(main, loading());
  const r = await attempt(() => api.get('/api/ops/delivery', 'Delivery performance'));
  if (!r) return mount(main, empty('Could not load the report.'));
  const lateTable = (rows, labelKey, labelName) => table([
    { label: labelName, key: labelKey },
    { label: 'Delivered', align: 'right', render: (x) => num(x.delivered) },
    { label: 'Late', align: 'right', render: (x) => num(x.late) },
    { label: '% late', align: 'right', render: (x) => `${x.pctLate}%` },
    { label: '', render: (x) => (x.aboveAverage ? badge('Above average', 'red') : badge('OK', 'green')) },
  ], rows);
  mount(main,
    card(cardHead('Delivery tiers', 'Shipping fee, promised days, average days to deliver and the share delivered on or before the estimate.'),
      h('div', { class: 'stats' }, r.tiers.map((t) => stat(t.deliveryTier, `${t.pctOnTime}% on time`, `${money(t.shippingFee)} · promised ${t.promisedDays}d · actual ${t.avgDaysToDeliver}d avg · ${num(t.delivered)} delivered`)))),
    h('div', { class: 'grid2' },
      card(cardHead('Late deliveries by carrier', `Compared with the overall late rate of ${r.overallPctLate}% (a scalar subquery).`), lateTable(r.carriers, 'carrierName', 'Carrier')),
      card(cardHead('Late deliveries by warehouse', 'The 12 warehouses with the highest late rate.'), lateTable(r.warehouses, 'facilityName', 'Warehouse'))));
}

// ---------------------------------------------------------------- at risk
function atrisk(main) {
  const out = h('div', {}, loading());
  const days = select([
    { value: '0', label: 'Overdue or due today' }, { value: '2', label: 'Due within 2 days' },
    { value: '-3', label: 'Overdue by 3+ days' }, { value: '-7', label: 'Overdue by a week+' }]);
  async function load() {
    mount(out, loading());
    const rows = await attempt(() => api.get(`/api/ops/at-risk${qs({ days: days.value })}`, 'At-risk packages'));
    if (!rows) return mount(out, empty('Could not load.'));
    mount(out, h('p', { class: 'muted small' }, `${rows.length} package${rows.length === 1 ? '' : 's'}`), table([
      { label: 'Order', render: (o) => `#${o.orderID}` },
      { label: 'Status', render: (o) => badge(o.status) },
      { label: 'Tier', key: 'deliveryTier' },
      { label: 'Ordered', render: (o) => fmtDate(o.orderDate) },
      { label: 'Due', render: (o) => fmtDate(o.estimatedDeliveryDate) },
      { label: 'Overdue', align: 'right', render: (o) => (o.daysOverdue > 0 ? h('span', { class: 'strong', style: { color: 'var(--red)' } }, `${o.daysOverdue} d`) : o.daysOverdue === 0 ? 'due today' : `in ${-o.daysOverdue} d`) },
      { label: 'Carrier', render: (o) => o.carrierName || '–' },
      { label: 'Warehouse', render: (o) => o.warehouse || 'not shipped' },
      { label: 'To', render: (o) => `${o.city}, ${o.province}` },
      { label: '', render: (o) => h('button', { class: 'btn ghost small', onclick: () => ctx.go(o.status === 'Processing' ? 'ops' : 'buyer', o.status === 'Processing' ? `fulfil/${o.orderID}` : `track/${o.orderID}`) }, o.status === 'Processing' ? 'Fulfil' : 'Track') },
    ], rows, { rowClass: (o) => (o.daysOverdue > 0 ? 'warn' : ''), emptyText: 'No packages at risk.', maxHeight: '620px' }));
  }
  days.addEventListener('change', load);
  mount(main, card(cardHead('At-risk packages', 'Late Delivery Detection: packages not delivered yet that are overdue or due soon, read from OrderStatusView.', days), out));
  load();
}

// ---------------------------------------------------------------- fulfil
function fulfil(main) {
  const L = ctx.state.lookups;
  const listBox = h('div', {}, loading());
  const detail = h('div', {});
  let selected = Number(ctx.arg) || null;

  async function loadList() {
    const rows = await attempt(() => api.get('/api/ops/processing', 'Processing orders'));
    if (!rows) return mount(listBox, empty('Could not load.'));
    mount(listBox, h('p', { class: 'muted small' }, `${rows.length} orders waiting, most urgent first. Click one to ship it.`), table([
      { label: 'Order', render: (o) => `#${o.orderID}` },
      { label: 'Tier', key: 'deliveryTier' },
      { label: 'Waiting', align: 'right', render: (o) => `${o.daysWaiting} d` },
      { label: 'Due', class: 'nowrap', render: (o) => fmtDate(o.estimatedDeliveryDate) },
      { label: 'To', render: (o) => o.city },
      { label: 'Items', render: (o) => h('span', { class: 'small' }, o.items) },
    ], rows, {
      onRow: (o) => { selected = o.orderID; loadDetail(); highlightRow(); },
      rowClass: (o) => (o.orderID === selected ? 'selected' : ''),
      emptyText: 'Every order has shipped.', maxHeight: '520px',
    }));
  }
  function highlightRow() {
    listBox.querySelectorAll('tr.selected').forEach((tr) => tr.classList.remove('selected'));
    [...listBox.querySelectorAll('tbody tr')].find((tr) => tr.firstChild.textContent === `#${selected}`)?.classList.add('selected');
  }

  async function loadDetail() {
    if (!selected) return mount(detail, card(null, empty('Pick an order on the left.')));
    mount(detail, card(null, loading()));
    const r = await attempt(() => api.get(`/api/ops/orders/${selected}/warehouses`, 'Warehouses that can ship'));
    if (!r) return mount(detail, card(null, empty('Could not load the order.')));
    if (r.order.shipmentID) return mount(detail, card(null, empty(`Order #${selected} has already shipped.`)));
    const whSel = select(r.warehouses.map((w) => ({ value: w.facilityID, label: `${w.facilityName} · ${w.distance}` })));
    const carriers = L.carriers.filter((c) => !/Freight/.test(c.carrierType));
    const carrierSel = select(carriers.map((c) => ({ value: c.carrierID, label: `${c.carrierName} (${c.carrierType})` })));
    mount(detail, card(cardHead(`Ship order #${selected}`, `To ${r.order.city}, ${r.order.province}`),
      table([
        { label: 'Product', key: 'productName' },
        { label: 'Qty', align: 'right', key: 'quantity' },
        { label: 'Units in all warehouses', align: 'right', render: (l) => num(l.unitsInAllWarehouses ?? 0) },
      ], r.lines),
      h('div', { class: 'muted small' }, 'Warehouses that hold enough of every product (relational division: NOT EXISTS a product they lack), closest first:'),
      r.warehouses.length
        ? h('div', { class: 'grid2' },
          field('Warehouse', whSel),
          field('Carrier', carrierSel),
          h('div', {}, h('button', {
            class: 'btn primary', onclick: async (e) => {
              const ok = await attempt(() => api.post(`/api/ops/orders/${selected}/ship`, { warehouseID: whSel.value, carrierID: carrierSel.value }, 'Ship order'), e.currentTarget);
              if (!ok) return;
              toast(`Order #${ok.orderID} shipped with tracking ${ok.trackingNumber}. The trigger took the stock from the warehouse.`);
              ctx.go('buyer', `track/${ok.orderID}`);
            },
          }, 'Ship order')))
        : h('div', { class: 'empty' }, 'No single warehouse holds everything. Receive incoming stock first, or transfer it between warehouses.')));
  }

  mount(main, h('div', { class: 'grid2', style: { alignItems: 'start', gridTemplateColumns: '1.3fr 1fr' } },
    card(cardHead('Orders to fulfil', 'Processing orders: assembled at a warehouse with enough stock, then shipped.'), listBox),
    detail));
  loadList().then(highlightRow);
  loadDetail();
}

// ---------------------------------------------------------------- deliveries
function deliveries(main) {
  const out = h('div', {}, loading());
  async function load() {
    const rows = await attempt(() => api.get('/api/ops/shipped', 'Shipped orders'));
    if (!rows) return mount(out, empty('Could not load.'));
    mount(out, table([
      { label: 'Order', render: (o) => `#${o.orderID}` },
      { label: 'Tracking', key: 'trackingNumber' },
      { label: 'Carrier', key: 'carrierName' },
      { label: 'To', key: 'city' },
      { label: 'Tier', key: 'deliveryTier' },
      { label: 'Due', render: (o) => fmtDate(o.estimatedDeliveryDate) },
      { label: '', render: (o) => (o.daysOverdue > 0 ? badge(`${o.daysOverdue} d late`, 'red') : badge('On time', 'green')) },
      {
        label: '', render: (o) => h('button', {
          class: 'btn small', onclick: async (e) => {
            const ok = await attempt(() => api.post(`/api/ops/orders/${o.orderID}/deliver`, {}, 'Record delivery'), e.currentTarget);
            if (!ok) return;
            toast(`Order #${o.orderID} delivered today. The customer can now request a refund for it.`);
            load();
          },
        }, 'Mark delivered'),
      },
    ], rows, { emptyText: 'Nothing is out for delivery.', maxHeight: '640px' }));
  }
  mount(main, card(cardHead('Record deliveries', 'Carrier updates: when a carrier confirms a package arrived, set its delivery date (UPDATE Orders).'), out));
  load();
}

// ---------------------------------------------------------------- receive
function receive(main) {
  const out = h('div', {}, loading());
  async function load() {
    const rows = await attempt(() => api.get('/api/ops/inbound', 'Inbound shipments'));
    if (!rows) return mount(out, empty('Could not load.'));
    const checks = new Map();
    const receiveBtn = h('button', {
      class: 'btn', onclick: async (e) => {
        const ids = [...checks].filter(([, c]) => c.checked).map(([id]) => id);
        if (!ids.length) return toast('Tick the shipments that arrived.', 'error');
        const ok = await attempt(() => api.post('/api/ops/inbound/receive', { shipmentIDs: ids }, 'Receive shipments'), e.currentTarget);
        if (!ok) return;
        toast(`Received ${ok.received} shipment${ok.received > 1 ? 's' : ''}. The trigger added the units to the warehouses.`);
        load();
      },
    }, 'Receive ticked shipments');
    mount(out,
      h('div', { class: 'row space' }, h('span', { class: 'muted small' }, `${rows.length} shipments in transit`), receiveBtn),
      table([
        { label: '', render: (s) => { const c = h('input', { type: 'checkbox' }); checks.set(s.shipmentID, c); return c; } },
        { label: 'Shipment', render: (s) => `#${s.shipmentID}` },
        { label: 'Sent', render: (s) => fmtDateTime(s.timeSent) },
        { label: 'From', render: (s) => `${s.fromFacility} (${s.fromCountry})` },
        { label: 'To', key: 'toWarehouse' },
        { label: 'Carrier', key: 'carrierName' },
        { label: 'Units', align: 'right', render: (s) => num(s.units) },
        { label: 'Items', render: (s) => h('span', { class: 'small' }, s.items) },
      ], rows, { emptyText: 'Nothing in transit.', maxHeight: '620px' }));
  }
  mount(main, card(cardHead('Receive stock', 'Inventory shipments still in transit. Receiving sets timeArrived; trg_inventory_shipment_arrive adds the units to the warehouse.'), out));
  load();
}

// ---------------------------------------------------------------- inventory
function inventory(main) {
  const L = ctx.state.lookups;
  const out = h('div', {}, loading());
  const wh = select(L.warehouses.map((w) => ({ value: w.facilityID, label: w.facilityName })), { name: 'wid' });
  const term = input({ name: 'q', placeholder: 'product name or ID' });
  const low = h('input', { type: 'checkbox' });
  const form = h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); load(); } },
    field('Warehouse', wh), field('Search', term),
    h('label', { class: 'row gap-s' }, low, 'Low stock only (under 5)'),
    h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Show')));
  wh.addEventListener('change', load);

  async function load() {
    mount(out, loading());
    const r = await attempt(() => api.get(`/api/ops/inventory/${wh.value}${qs({ q: term.value, low: low.checked ? 1 : '' })}`, 'Warehouse inventory'));
    if (!r) return mount(out, empty('Could not load.'));
    const cleanup = h('button', {
      class: 'btn ghost small', disabled: !r.summary.emptySlots, onclick: async (e) => {
        if (!confirm('Delete this warehouse\'s empty rows that have no delivery on the way?')) return;
        const ok = await attempt(() => api.post(`/api/ops/inventory/${wh.value}/cleanup`, {}, 'Clear empty slots'), e.currentTarget);
        if (!ok) return;
        toast(`Deleted ${ok.deleted} empty row${ok.deleted === 1 ? '' : 's'}.`);
        load();
      },
    }, 'Clear empty slots');
    mount(out,
      h('div', { class: 'stats' },
        stat('Products tracked', num(r.summary.products)),
        stat('Units on the shelves', num(r.summary.units)),
        stat('Low stock (1–4)', num(r.summary.lowStock)),
        h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Empty slots'), h('div', { class: 'row space' }, h('div', { class: 'stat-value' }, num(r.summary.emptySlots)), cleanup))),
      table([
        { label: 'Product', render: (p) => h('div', {}, h('div', { class: 'strong' }, p.productName), h('div', { class: 'muted small' }, `#${p.productID} · ${p.category}`)) },
        { label: 'Listing', render: (p) => badge(p.listingStatus) },
        { label: 'On the shelf', align: 'right', render: (p) => (p.quantityAvailable === 0 ? badge('0', 'red') : p.quantityAvailable < 5 ? badge(String(p.quantityAvailable), 'amber') : num(p.quantityAvailable)) },
        { label: 'On the way', align: 'right', render: (p) => (p.unitsOnTheWay ? num(p.unitsOnTheWay) : '–') },
      ], r.rows, { emptyText: 'No products match.', maxHeight: '560px' }));
  }
  mount(main, card(cardHead('Warehouse inventory', 'Stock levels update automatically: shipping an order, receiving a shipment and refunds all change them through triggers.'), form, out));
  load();
}
