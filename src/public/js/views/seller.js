// Seller view: listings with order statistics, posting and removing
// listings, price changes, and restocking from factories.
import { api, qs } from '../api.js';
import { productPic } from '../art.js';
import {
  h, mount, money, num, fmtDate, fmtDateTime, badge, toast, attempt, card, cardHead, loading, empty,
  field, input, select, formData, table, sectionNav, picker, barChart, stat,
} from '../ui.js';

const SECTIONS = [
  { id: 'listings', label: 'My listings' },
  { id: 'post', label: 'Post a listing' },
  { id: 'prices', label: 'Change prices' },
  { id: 'restock', label: 'Restock' },
];

let ctx;
let data;       // { supplier, listings, monthly }

export async function render(app, c) {
  ctx = c;
  if (!c.state.supplierID) return renderPicker(app);
  data = await attempt(() => api.get(`/api/seller/${c.state.supplierID}/listings`, 'Load listings'));
  if (!data) { c.state.supplierID = null; return renderPicker(app); }
  const section = SECTIONS.some((s) => s.id === c.section) ? c.section : 'listings';
  const main = h('div', { class: 'main' });
  mount(app, h('div', { class: 'layout' },
    h('aside', { class: 'side' },
      h('div', { class: 'persona' },
        h('div', { class: 'avatar' }, data.supplier.supplierName.split(' ').map((w) => w[0]).join('').slice(0, 2)),
        h('div', {}, h('div', { class: 'persona-name' }, data.supplier.supplierName), h('div', { class: 'muted small' }, `Supplier #${data.supplier.supplierID} · ${data.supplier.city || ''}`)),
        h('button', { class: 'btn ghost small', onclick: () => { ctx.state.supplierID = null; ctx.saveState(); render(app, ctx); } }, 'Change')),
      sectionNav(SECTIONS, section, (id) => ctx.go('seller', id))),
    main));
  ({ listings, post, prices, restock })[section](main);
}

function renderPicker(app) {
  mount(app, h('div', { class: 'narrow' }, card(
    cardHead('Which supplier are you?', 'Pick a supplier to act as. Suppliers with the most listings are listed first.'),
    picker({
      placeholder: 'Search by name or supplier ID',
      load: (term) => api.get(`/api/suppliers${qs({ q: term })}`, 'Search suppliers'),
      describe: (r) => ({ id: r.supplierID, title: r.supplierName, sub: `#${r.supplierID} · ${r.listings} listings · ${r.city}` }),
      onPick: (r) => { ctx.state.supplierID = r.supplierID; ctx.saveState(); render(app, ctx); },
    }))));
}

async function reload() {
  data = await api.get(`/api/seller/${ctx.state.supplierID}/listings`, 'Load listings');
}

// ---------------------------------------------------------------- listings
function listings(main) {
  const highlight = Number(ctx.arg) || null;
  const L = data.listings;
  const active = L.filter((l) => l.listingStatus === 'Active');
  const totals = L.reduce((t, l) => ({ orders: t.orders + l.timesOrdered, units: t.units + l.unitsSold, revenue: t.revenue + l.netRevenue }), { orders: 0, units: 0, revenue: 0 });
  const statusFilter = select([{ value: 'all', label: 'All listings' }, { value: 'Active', label: 'Active only' }, { value: 'Inactive', label: 'Removed only' }]);
  const tableBox = h('div', {});

  function drawTable() {
    const rows = statusFilter.value === 'all' ? L : L.filter((l) => l.listingStatus === statusFilter.value);
    mount(tableBox, table([
      { label: 'Product', render: (l) => h('div', { class: 'with-pic' }, productPic(l, 'sm'), h('div', {}, h('div', { class: 'strong' }, l.productName), h('div', { class: 'muted small' }, `${l.category} · listed ${fmtDate(l.listingDate)}`))) },
      { label: 'Status', render: (l) => badge(l.listingStatus === 'Active' ? 'Active' : 'Inactive') },
      { label: 'Price', align: 'right', render: (l) => money(l.listingPrice) },
      { label: 'Orders', align: 'right', render: (l) => num(l.timesOrdered) },
      { label: 'Revenue', align: 'right', render: (l) => money(l.netRevenue) },
      { label: 'In stock', align: 'right', render: (l) => num(l.unitsInStock) },
      {
        label: '', render: (l) => h('button', {
          class: `btn small ${l.listingStatus === 'Active' ? 'ghost' : ''}`,
          onclick: async (e) => {
            const to = l.listingStatus === 'Active' ? 'Inactive' : 'Active';
            const ok = await attempt(() => api.post(`/api/seller/${ctx.state.supplierID}/listings/${l.productID}/status`, { status: to }, to === 'Inactive' ? 'Remove listing' : 'Relist product'), e.currentTarget);
            if (!ok) return;
            toast(to === 'Inactive' ? `${l.productName} removed: customers can no longer order it.` : `${l.productName} is for sale again.`);
            await reload();
            ctx.go('seller', `listings/${l.productID}`);
          },
        }, l.listingStatus === 'Active' ? 'Remove listing' : 'Relist'),
      },
    ], rows, { rowClass: (l) => (l.productID === highlight ? 'selected' : ''), emptyText: 'No listings.' }));
  }
  statusFilter.addEventListener('change', drawTable);
  drawTable();

  mount(main,
    card(cardHead('How often your products are ordered', 'Orders per month'),
      h('div', { class: 'stats' },
        stat('Listings', `${active.length} active`, `${L.length - active.length} removed`),
        stat('Orders', num(totals.orders), `${num(totals.units)} units`),
        stat('Revenue', money(totals.revenue), 'after refunds')),
      barChart(data.monthly, { label: (m) => m.month.slice(2), value: (m) => m.orders, format: (v) => `${v} orders` })),
    card(cardHead('Your listings', null, statusFilter), tableBox));
}

// ---------------------------------------------------------------- post
function post(main) {
  const L = ctx.state.lookups;
  const form = h('form', {
    class: 'grid2',
    onsubmit: async (e) => {
      e.preventDefault();
      const r = await attempt(() => api.post(`/api/seller/${ctx.state.supplierID}/listings`, formData(form), 'Post listing'), e.submitter);
      if (!r) return;
      toast(`Listing posted as product #${r.productID}. It is now in the catalogue.`);
      await reload();
      ctx.go('seller', `listings/${r.productID}`);
    },
  },
  field('Product name', input({ name: 'productName', required: true, maxlength: 255, placeholder: 'e.g. Summit Travel Mug' })),
  field('Listing title', input({ name: 'listingName', maxlength: 255, placeholder: 'shown to customers (optional)' })),
  field('Category', select(L.categories, { name: 'category' })),
  field('Brand', input({ name: 'brand', maxlength: 100, placeholder: 'optional' })),
  field('Price (CAD)', input({ name: 'listingPrice', type: 'number', min: '0.01', step: '0.01', required: true, placeholder: '18.99' })),
  h('div', { class: 'row', style: { alignItems: 'flex-end' } }, h('button', { class: 'btn primary', type: 'submit' }, 'Post listing')));
  // live preview of how customers will see it
  const preview = h('div', {});
  function drawPreview() {
    const f = formData(form);
    const name = f.productName || 'Your product';
    mount(preview, h('article', { class: 'product' },
      productPic({ productName: name, category: f.category, brand: f.brand || data.supplier.supplierName }, 'lg'),
      h('div', { class: 'product-name' }, f.listingName || name),
      h('div', { class: 'product-meta' }, `by ${data.supplier.supplierName}`),
      h('div', { class: 'product-foot' }, h('span', { class: 'price' }, money(Number(f.listingPrice) || 0)))));
  }
  form.addEventListener('input', drawPreview);
  drawPreview();
  mount(main, card(cardHead('Post a listing', 'It goes on sale right away. Restock it so customers can buy it.'),
    h('div', { class: 'listing-preview' }, h('div', {}, h('div', { class: 'field-label' }, 'Preview'), preview), form)));
}

// ---------------------------------------------------------------- prices
function prices(main) {
  const L = ctx.state.lookups;
  const preview = h('div', {});
  const cat = select(L.categories, { name: 'category' });
  const pct = input({ name: 'percent', type: 'number', min: -50, max: 100, step: '0.5', value: 5, required: true });
  function drawPreview() {
    const p = Number(pct.value) || 0;
    const rows = data.listings.filter((l) => l.listingStatus === 'Active' && l.category === cat.value);
    mount(preview, table([
      { label: 'Product', render: (l) => h('div', { class: 'with-pic' }, productPic(l, 'xs'), l.productName) },
      { label: 'Current price', align: 'right', render: (l) => money(l.listingPrice) },
      { label: 'New price', align: 'right', render: (l) => money(Math.round(l.listingPrice * (1 + p / 100) * 100) / 100) },
    ], rows, { emptyText: `You have no Active ${cat.value} listings.` }));
  }
  cat.addEventListener('change', drawPreview);
  pct.addEventListener('input', drawPreview);
  drawPreview();
  const form = h('form', {
    class: 'filters',
    onsubmit: async (e) => {
      e.preventDefault();
      const r = await attempt(() => api.post(`/api/seller/${ctx.state.supplierID}/prices`, formData(form), 'Change prices'), e.submitter);
      if (!r) return;
      toast(`Updated ${r.changed} listing${r.changed > 1 ? 's' : ''}. Orders already placed keep the price paid.`);
      await reload();
      prices(main);
    },
  }, field('Category', cat), field('Change by %', pct, '-50 to +100'), h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Apply to all')));
  mount(main, card(cardHead('Change prices', 'Raise or lower every active listing in a category at once.'), form, preview));
}

// ---------------------------------------------------------------- restock
function restock(main) {
  const L = ctx.state.lookups;
  const active = data.listings.filter((l) => l.listingStatus === 'Active');
  const productSel = select(active.map((l) => ({ value: l.productID, label: `${l.productName} (${num(l.unitsInStock)} in stock)` })), { name: 'productID' });
  const factorySel = select([], { name: 'factoryID' });
  const factoryInfo = h('div', { class: 'muted small' });
  const history = h('div', {}, loading());
  let factories = [];

  async function loadFactories() {
    if (!productSel.value) return;
    factories = await attempt(() => api.get(`/api/seller/${ctx.state.supplierID}/products/${productSel.value}/factories`, 'Factories for product')) || [];
    mount(factorySel, ...factories.map((f) => h('option', { value: f.facilityID }, `${f.facilityName} (${f.country})${f.pastPurchases ? ` · bought ${f.pastPurchases}×` : ''}`)));
    showFactory();
  }
  function showFactory() {
    const f = factories.find((x) => String(x.facilityID) === factorySel.value);
    mount(factoryInfo, f ? `${f.city}, ${f.country} · lead time ${f.productionLeadTime} days · ${num(f.unitsAtFactory)} units already at the factory` : '');
  }
  const restockPic = h('div', {});
  const drawRestockPic = () => {
    const l = active.find((x) => String(x.productID) === productSel.value);
    mount(restockPic, l ? h('div', { class: 'col' }, productPic(l, 'lg'), h('div', { class: 'strong' }, l.productName), h('div', { class: 'muted small' }, `${num(l.unitsInStock)} in stock · ${num(l.timesOrdered)} orders`)) : null);
  };
  productSel.addEventListener('change', () => { drawRestockPic(); loadFactories(); });
  factorySel.addEventListener('change', showFactory);

  const form = h('form', {
    class: 'grid2',
    onsubmit: async (e) => {
      e.preventDefault();
      const f = formData(form);
      const r = await attempt(() => api.post(`/api/seller/${ctx.state.supplierID}/restocks`, f, 'Restock'), e.submitter);
      if (!r) return;
      toast(`Purchase #${r.purchaseID} recorded${r.shipmentID ? ` and shipment #${r.shipmentID} is on its way` : ''}. Factory now holds ${num(r.factoryStock?.quantityAvailable ?? 0)} units.`);
      await reload();
      loadHistory();
      loadFactories();
    },
  },
  field('Product', productSel),
  field('Factory', factorySel, factoryInfo),
  field('Units to buy', input({ name: 'quantity', type: 'number', min: 1, max: 100000, value: 200, required: true })),
  field('Units to ship to a warehouse now', input({ name: 'shipQuantity', type: 'number', min: 0, value: 100, required: true }), '0 keeps them at the factory'),
  field('Destination warehouse', select(L.warehouses.map((w) => ({ value: w.facilityID, label: `${w.facilityName}` })), { name: 'warehouseID' })),
  field('Carrier', select(L.carriers.filter((c) => /Freight/.test(c.carrierType)).map((c) => ({ value: c.carrierID, label: `${c.carrierName} (${c.carrierType})` })), { name: 'carrierID' })),
  h('div', {}, h('button', { class: 'btn primary', type: 'submit', disabled: !active.length }, 'Buy and ship')));

  const filters = h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); loadHistory(); } },
    field('Product', select([{ value: '', label: 'All products' }, ...data.listings.map((l) => ({ value: l.productID, label: l.productName }))], { name: 'product' })),
    field('From', input({ type: 'date', name: 'from' })),
    field('To', input({ type: 'date', name: 'to' })),
    h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Filter')));

  async function loadHistory() {
    mount(history, loading());
    const r = await attempt(() => api.get(`/api/seller/${ctx.state.supplierID}/restocks${qs(formData(filters))}`, 'Restock history'));
    if (!r) return mount(history, empty('Could not load the history.'));
    mount(history,
      h('h3', {}, 'Purchases from factories'),
      table([
        { label: '#', key: 'purchaseID' },
        { label: 'Date', render: (p) => fmtDate(p.purchaseDate) },
        { label: 'Product', key: 'productName' },
        { label: 'Factory', render: (p) => `${p.factory} (${p.country})` },
        { label: 'Units', align: 'right', render: (p) => num(p.quantityPurchased) },
        { label: 'Unit cost', align: 'right', render: (p) => money(p.unitCost) },
        { label: 'Total', align: 'right', render: (p) => money(p.totalCost) },
      ], r.purchases, { emptyText: 'No purchases in this range.', maxHeight: '320px' }),
      h('h3', { class: 'mt' }, 'Deliveries from factories to warehouses'),
      table([
        { label: 'Shipment', key: 'shipmentID' },
        { label: 'Sent', render: (d) => fmtDateTime(d.timeSent) },
        { label: 'Arrived', render: (d) => (d.timeArrived ? fmtDateTime(d.timeArrived) : badge('In transit', 'blue')) },
        { label: 'Product', key: 'productName' },
        { label: 'Units', align: 'right', render: (d) => num(d.quantity) },
        { label: 'From', render: (d) => `${d.fromFacility} (${d.fromCountry})` },
        { label: 'To', key: 'toWarehouse' },
        { label: 'Carrier', key: 'carrierName' },
      ], r.deliveries, { emptyText: 'No deliveries in this range.', maxHeight: '360px' }));
  }

  mount(main,
    card(cardHead('Restock a product', 'Buy units from a factory and send them to a warehouse. Operations receives them when they arrive.'), h('div', { class: 'listing-preview' }, restockPic, form)),
    card(cardHead('Restock history'), filters, history));
  drawRestockPic();
  loadFactories();
  loadHistory();
}
