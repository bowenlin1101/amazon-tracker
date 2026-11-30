// Buyer view: shop (search + cart + checkout), order history with refunds,
// package tracking, recommendations and saved addresses.
import { api, qs } from '../api.js';
import {
  h, mount, money, num, fmtDate, fmtDateTime, addDays, badge, toast, attempt, card, cardHead,
  loading, empty, field, input, select, formData, table, sectionNav, picker,
} from '../ui.js';

const SECTIONS = [
  { id: 'shop', label: 'Shop' },
  { id: 'orders', label: 'My orders' },
  { id: 'track', label: 'Track a package' },
  { id: 'recommended', label: 'Recommended' },
  { id: 'addresses', label: 'Addresses' },
];

let ctx;          // { state, go, saveState, section, arg }
let profile;      // { customer, addresses }

export async function render(app, c) {
  ctx = c;
  const section = SECTIONS.some((s) => s.id === c.section) ? c.section : 'shop';
  // tracking works without choosing a customer
  if (section === 'track' && !c.state.customerID) return renderShell(app, section, null);
  if (!c.state.customerID) return renderPicker(app);
  profile = await attempt(() => api.get(`/api/buyer/${c.state.customerID}`, 'Load customer'));
  if (!profile) { c.state.customerID = null; return renderPicker(app); }
  return renderShell(app, section, profile);
}

function renderPicker(app) {
  mount(app, h('div', { class: 'narrow' }, card(
    cardHead('Who is shopping?', 'Pick a customer to act as. Customers with the most orders are listed first.'),
    picker({
      placeholder: 'Search by name or customer ID',
      load: (term) => api.get(`/api/customers${qs({ q: term })}`, 'Search customers'),
      describe: (r) => ({ id: r.customerID, title: `${r.firstName} ${r.lastName}`, sub: `#${r.customerID} · ${r.orders} orders · ${r.email}` }),
      onPick: (r) => { ctx.state.customerID = r.customerID; ctx.state.cart = {}; ctx.saveState(); render(app, ctx); },
    }))));
}

function renderShell(app, section, prof) {
  const main = h('div', { class: 'main' });
  const side = h('aside', { class: 'side' },
    prof ? h('div', { class: 'persona' },
      h('div', { class: 'avatar' }, prof.customer.firstName[0] + prof.customer.lastName[0]),
      h('div', {},
        h('div', { class: 'persona-name' }, `${prof.customer.firstName} ${prof.customer.lastName}`),
        h('div', { class: 'muted small' }, `Customer #${prof.customer.customerID}`)),
      h('button', { class: 'btn ghost small', onclick: () => { ctx.state.customerID = null; ctx.state.cart = {}; ctx.saveState(); render(app, ctx); } }, 'Change'))
      : h('div', { class: 'persona' }, h('div', { class: 'muted small' }, 'Anyone can track a package.'),
        h('button', { class: 'btn ghost small', onclick: () => ctx.go('buyer', 'shop') }, 'Shop as a customer')),
    sectionNav(SECTIONS, section, (id) => ctx.go('buyer', id)),
    cartSummary());
  mount(app, h('div', { class: 'layout' }, side, main));
  ({ shop, orders, track, recommended, addresses })[section](main);
}

// ---------------------------------------------------------------- cart
function cartItems() {
  return Object.values(ctx.state.cart);
}

function cartSummary() {
  const items = cartItems();
  if (!items.length || !ctx.state.customerID) return null;
  const total = items.reduce((s, i) => s + i.product.listingPrice * i.quantity, 0);
  return h('div', { class: 'cart-mini' },
    h('div', { class: 'row space' }, h('strong', {}, `Cart · ${items.length} item${items.length > 1 ? 's' : ''}`), h('span', {}, money(total))),
    h('button', { class: 'btn small full', onclick: () => ctx.go('buyer', 'shop') }, 'Go to checkout'));
}

function addToCart(product, quantity = 1) {
  const existing = ctx.state.cart[product.productID];
  const q = (existing ? existing.quantity : 0) + quantity;
  if (product.available !== undefined && q > product.available) {
    toast(`Only ${product.available} of ${product.productName} available.`, 'error');
    return;
  }
  ctx.state.cart[product.productID] = { product, quantity: q };
  toast(`Added ${product.productName} to the cart.`);
}

// ---------------------------------------------------------------- shop
function shop(main) {
  const L = ctx.state.lookups;
  const results = h('div', {}, loading());
  const cartBox = h('div', {});
  const addrSelect = select([
    ...profile.addresses.map((a, i) => ({ value: String(i), label: `${a.street}, ${a.city}` })),
    { value: '', label: 'Any city' },
  ], { name: 'deliverTo' });

  const form = h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); search(); } },
    field('Search', input({ name: 'q', placeholder: 'e.g. headphones, Aurora, Books' })),
    field('Category', select([{ value: '', label: 'All categories' }, ...L.categories], { name: 'category' })),
    field('Min price', input({ name: 'minPrice', type: 'number', min: 0, step: '0.01', placeholder: '0' })),
    field('Max price', input({ name: 'maxPrice', type: 'number', min: 0, step: '0.01', placeholder: 'any' })),
    field('Supplier', input({ name: 'supplier', placeholder: 'name contains…' })),
    field('Availability', select([{ value: 'any', label: 'Any' }, { value: 'in', label: 'In stock' }, { value: 'out', label: 'Out of stock' }], { name: 'stock' })),
    field('Sort by', select([
      { value: 'popular', label: 'Popularity (times ordered)' }, { value: 'price_asc', label: 'Price: low to high' },
      { value: 'price_desc', label: 'Price: high to low' }, { value: 'newest', label: 'Newest first' }], { name: 'sort' })),
    field('Same-Day check for', addrSelect),
    h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Search')));

  async function search() {
    const f = formData(form);
    const addr = profile.addresses[Number(f.deliverTo)];
    mount(results, loading('Searching…'));
    const rows = await attempt(() => api.get(`/api/buyer/products${qs({ ...f, deliverTo: undefined, city: addr ? addr.city : '' })}`, 'Product search'));
    if (!rows) return mount(results, empty('Search failed.'));
    mount(results, h('p', { class: 'muted small' }, `${rows.length} product${rows.length === 1 ? '' : 's'}${rows.length === 60 ? ' (first 60)' : ''}`),
      table([
        { label: 'Product', render: (r) => h('div', {}, h('div', { class: 'strong' }, r.productName), h('div', { class: 'muted small' }, `${r.category} · ${r.brand || 'no brand'} · listed ${fmtDate(r.listingDate)}`)) },
        { label: 'Supplier', key: 'supplierName' },
        { label: 'Price', align: 'right', render: (r) => money(r.listingPrice) },
        { label: 'Available', align: 'right', render: (r) => (r.available > 0 ? num(r.available) : badge('Out of stock', 'red')) },
        { label: 'Ordered', align: 'right', render: (r) => `${num(r.timesOrdered)}×` },
        { label: 'Same-Day', render: (r) => (addr ? (r.sameDay ? badge(`Yes · ${addr.city}`, 'green') : h('span', { class: 'muted small' }, 'No')) : h('span', { class: 'muted small' }, 'pick an address')) },
        { label: '', render: (r) => h('button', { class: 'btn small', disabled: r.available <= 0, onclick: () => { addToCart({ ...r, sameDayCity: addr ? addr.city : null }); renderCart(); } }, 'Add') },
      ], rows, { emptyText: 'No products match these filters.' }));
  }

  function renderCart() {
    mount(cartBox, checkout(renderCart));
    const mini = document.querySelector('.cart-mini');
    const fresh = cartSummary();
    if (mini && fresh) mini.replaceWith(fresh); else if (mini) mini.remove();
    else if (fresh) document.querySelector('.side').append(fresh);
  }

  mount(main,
    card(cardHead('Find products', 'Product Search and Filtering: keyword, category, price, supplier and availability, with Same-Day eligibility at one of your addresses.'), form, results),
    cartBox);
  renderCart();
  search();
}

function checkout(rerender) {
  const items = cartItems();
  if (!items.length) return null;
  const L = ctx.state.lookups;
  const addresses = profile.addresses;
  const addrChoice = select([
    ...addresses.map((a, i) => ({ value: String(i), label: `${a.street}, ${a.city} ${a.province} ${a.postalCode}` })),
    { value: 'new', label: '+ Enter a new address' },
  ], { name: 'address' });
  const newAddr = h('div', { class: 'grid4 hidden' },
    field('Street', input({ name: 'street', placeholder: '1151 Richmond St' })),
    field('City', input({ name: 'city', placeholder: 'London' })),
    field('Province', select(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'], { name: 'province' })),
    field('Postal code', input({ name: 'postalCode', placeholder: 'N6A 3K7', maxlength: 7 })));
  addrChoice.addEventListener('change', () => newAddr.classList.toggle('hidden', addrChoice.value !== 'new'));
  if (!addresses.length) { addrChoice.value = 'new'; newAddr.classList.remove('hidden'); }

  const itemsTotal = items.reduce((s, i) => s + i.product.listingPrice * i.quantity, 0);
  const tierCards = h('div', { class: 'tiers' }, L.tiers.map((t, idx) => h('label', { class: 'tier' },
    h('input', { type: 'radio', name: 'tier', value: t.deliveryTier, checked: idx === 0 }),
    h('div', {},
      h('div', { class: 'strong' }, t.deliveryTier),
      h('div', { class: 'muted small' }, `${money(t.shippingFee)} · arrives by ${fmtDate(addDays(L.today, t.deliveryDays))}`)))));

  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const f = formData(form);
      const address = f.address === 'new'
        ? { street: f.street, city: f.city, province: f.province, postalCode: f.postalCode }
        : addresses[Number(f.address)];
      const result = await attempt(() => api.post(`/api/buyer/${ctx.state.customerID}/orders`, {
        tier: f.tier, address, items: items.map((i) => ({ productID: i.product.productID, quantity: i.quantity })),
      }, 'Place order'), e.submitter);
      if (!result) return;
      ctx.state.cart = {};
      toast(`Order #${result.orderID} placed. It is now Processing.`);
      ctx.go('buyer', `orders/${result.orderID}/new`);
    },
  },
  table([
    { label: 'Product', render: (i) => i.product.productName },
    { label: 'Price', align: 'right', render: (i) => money(i.product.listingPrice) },
    { label: 'Qty', align: 'right', render: (i) => input({ type: 'number', min: 1, max: 20, value: i.quantity, class: 'input qty', onchange: (e) => { const v = Math.max(1, Math.min(20, Number(e.target.value) || 1)); i.quantity = v; rerender(); } }) },
    { label: 'Subtotal', align: 'right', render: (i) => money(i.product.listingPrice * i.quantity) },
    { label: '', render: (i) => h('button', { class: 'btn ghost small', type: 'button', onclick: () => { delete ctx.state.cart[i.product.productID]; rerender(); } }, 'Remove') },
  ], items),
  h('div', { class: 'grid2 mt' },
    h('div', {}, field('Deliver to', addrChoice, 'A new address is saved to your account.'), newAddr),
    h('div', {}, h('div', { class: 'field-label' }, 'Delivery tier'), tierCards,
      h('p', { class: 'muted small' }, 'Same-Day needs one warehouse in the delivery city that has every product in the cart.'))),
  h('div', { class: 'row space mt' },
    h('div', { class: 'muted' }, `Items ${money(itemsTotal)} + shipping`),
    h('button', { class: 'btn primary', type: 'submit' }, 'Place order')));
  return card(cardHead('Your cart', 'Placing an order inserts one Orders row and an OrderContains row per product, in one transaction.'), form);
}

// ---------------------------------------------------------------- orders
function orders(main) {
  const list = h('div', {}, loading());
  const highlight = parseInt(ctx.arg, 10) || null;
  const justPlaced = /\/new$/.test(ctx.arg || '');
  const form = h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); load(); } },
    field('From', input({ type: 'date', name: 'from' })),
    field('To', input({ type: 'date', name: 'to' })),
    field('Status', select([{ value: '', label: 'Any status' }, 'Processing', 'Shipped', 'Delivered', 'Refunded'], { name: 'status' })),
    field('Product name', input({ name: 'product', placeholder: 'contains…' })),
    h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Filter')));

  async function load() {
    mount(list, loading());
    const rows = await attempt(() => api.get(`/api/buyer/${ctx.state.customerID}/orders${qs(formData(form))}`, 'Order history'));
    if (!rows) return mount(list, empty('Could not load orders.'));
    mount(list, rows.length ? rows.map((o) => orderCard(o, o.orderID === highlight, load, justPlaced)) : empty('No orders match these filters.'));
    const hl = list.querySelector('.order.highlight');
    if (hl) hl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  mount(main, card(cardHead('My orders', 'Customer Order History: every order with its status, address, products and total. Filter by date, status or product.'), form, list));
  load();
}

function orderCard(o, highlighted, reload, justPlaced) {
  const refundBox = h('div', {});
  const canRefund = o.status === 'Delivered' && o.refundState !== 'Refunded';
  return h('article', { class: `order ${highlighted ? 'highlight' : ''}` },
    h('div', { class: 'order-head' },
      h('div', {},
        h('div', { class: 'row gap-s' }, h('strong', {}, `Order #${o.orderID}`), badge(o.status), o.refundState ? badge(o.refundState) : null, highlighted && justPlaced ? badge('Just placed', 'violet') : null),
        h('div', { class: 'muted small' }, `${fmtDate(o.orderDate)} · ${o.deliveryTier} · to ${o.street}, ${o.city} ${o.province} ${o.postalCode}`)),
      h('div', { class: 'right' },
        h('div', { class: 'strong' }, money(o.orderTotal)),
        o.refundedAmount ? h('div', { class: 'muted small' }, `refunded ${money(o.refundedAmount)}`) : null)),
    table([
      { label: 'Product', key: 'productName' },
      { label: 'Qty', align: 'right', key: 'quantity' },
      { label: 'Price', align: 'right', render: (l) => money(l.unitPriceAtPurchase) },
      { label: 'Refunded', align: 'right', render: (l) => (l.refunded ? `${l.refunded} unit${l.refunded > 1 ? 's' : ''}` : '–') },
    ], o.lines),
    h('div', { class: 'order-foot' },
      h('div', { class: 'muted small' },
        `Items ${money(o.itemsTotal)} + shipping ${money(o.shippingFee)} · `,
        o.actualDeliveryDate ? `delivered ${fmtDate(o.actualDeliveryDate)}` : `estimated ${fmtDate(o.estimatedDeliveryDate)}`,
        o.trackingNumber ? ` · tracking ${o.trackingNumber}` : ''),
      h('div', { class: 'row gap-s' },
        h('button', { class: 'btn ghost small', onclick: () => ctx.go('buyer', `track/${o.orderID}`) }, 'Track'),
        h('button', { class: 'btn ghost small', onclick: () => ctx.go('map', `order/${o.orderID}`) }, 'Journey map'),
        canRefund ? h('button', { class: 'btn small', onclick: () => mount(refundBox, refundForm(o, reload)) }, 'Request refund') : null)),
    refundBox);
}

function refundForm(o, reload) {
  const lines = o.lines.filter((l) => l.refunded < l.quantity);
  const reason = select(['Item arrived damaged', 'Wrong item received', 'Item not as described', 'Defective on arrival', 'Arrived too late', 'No longer needed'], { name: 'reason' });
  const qtyInputs = lines.map((l) => ({ line: l, el: input({ type: 'number', min: 0, max: l.quantity - l.refunded, value: 0, class: 'input qty' }) }));
  async function submit(body, btn) {
    const r = await attempt(() => api.post(`/api/buyer/${ctx.state.customerID}/orders/${o.orderID}/refunds`, { reason: reason.value, ...body }, 'Refund'), btn);
    if (!r) return;
    toast(`Refunded ${r.refundedLines} product line${r.refundedLines > 1 ? 's' : ''}. The units went back to the warehouse's stock.`);
    reload();
  }
  return h('div', { class: 'refund' },
    h('div', { class: 'row space' }, h('strong', {}, 'Refund'), field('Reason', reason)),
    table([
      { label: 'Product', render: (x) => x.line.productName },
      { label: 'Can refund', align: 'right', render: (x) => x.line.quantity - x.line.refunded },
      { label: 'Units to refund', align: 'right', render: (x) => x.el },
    ], qtyInputs),
    h('div', { class: 'row gap-s mt' },
      h('button', {
        class: 'btn', onclick: (e) => {
          const items = qtyInputs.map((x) => ({ productID: x.line.productID, quantity: Number(x.el.value) || 0 })).filter((x) => x.quantity > 0);
          if (!items.length) return toast('Enter how many units to refund.', 'error');
          submit({ items }, e.currentTarget);
        },
      }, 'Refund selected units'),
      h('button', { class: 'btn danger', onclick: (e) => submit({ wholeOrder: true }, e.currentTarget) }, 'Refund the whole order')));
}

// ---------------------------------------------------------------- track
function track(main) {
  const out = h('div', {});
  const box = input({ name: 'q', placeholder: 'Order ID (e.g. 5752) or tracking number (e.g. 1Z885980985854)', value: ctx.arg || '' });
  const form = h('form', { class: 'row gap-s', onsubmit: (e) => { e.preventDefault(); run(); } }, box, h('button', { class: 'btn', type: 'submit' }, 'Track'));
  async function run() {
    if (!box.value.trim()) return;
    mount(out, loading());
    const rows = await attempt(() => api.get(`/api/track${qs({ q: box.value.trim() })}`, 'Track package'));
    mount(out, rows ? rows.map(trackCard) : empty('Nothing found.'));
  }
  mount(main, card(cardHead('Track a package', 'Look up any package by order ID or tracking number. One tracking number can cover several orders shipped together.'), form, out));
  if (box.value) run();
}

function trackCard(t) {
  const steps = [
    { label: 'Ordered', done: true, when: fmtDate(t.orderDate) },
    { label: 'Shipped', done: t.status !== 'Processing', when: t.timeSent ? `${fmtDateTime(t.timeSent)} from ${t.shippedFrom}` : 'being assembled at a warehouse' },
    { label: 'Delivered', done: t.status === 'Delivered', when: t.actualDeliveryDate ? fmtDate(t.actualDeliveryDate) : `expected by ${fmtDate(t.estimatedDeliveryDate)}` },
  ];
  const late = t.actualDeliveryDate ? t.actualDeliveryDate > t.estimatedDeliveryDate
    : t.estimatedDeliveryDate < ctx.state.lookups.today;
  return h('article', { class: 'order' },
    h('div', { class: 'order-head' },
      h('div', {},
        h('div', { class: 'row gap-s' }, h('strong', {}, `Order #${t.orderID}`), badge(t.status), late ? badge(t.actualDeliveryDate ? 'Arrived late' : 'Running late', 'red') : null),
        h('div', { class: 'muted small' }, `${t.deliveryTier} to ${t.city}, ${t.province}`)),
      h('button', { class: 'btn ghost small', onclick: () => ctx.go('map', `order/${t.orderID}`) }, 'See journey on the map')),
    h('ol', { class: 'steps' }, steps.map((s) => h('li', { class: s.done ? 'done' : '' }, h('div', { class: 'strong' }, s.label), h('div', { class: 'muted small' }, s.when)))),
    t.carrierName ? h('div', { class: 'muted small' }, 'Carrier: ', h('strong', {}, t.carrierName), ` · ${t.trackingNumber} · `,
      h('a', { href: t.trackingWebsite, target: '_blank', rel: 'noopener' }, 'carrier tracking site'), ` · ${t.carrierPhone || ''}`) : null);
}

// ---------------------------------------------------------------- recommended
async function recommended(main) {
  mount(main, loading());
  const r = await attempt(() => api.get(`/api/buyer/${ctx.state.customerID}/recommendations`, 'Recommendations'));
  if (!r) return mount(main, empty('Could not load recommendations.'));
  const grid = (rows, sub) => (rows.length ? h('div', { class: 'cards' }, rows.map((p) => h('div', { class: 'pcard' },
    h('div', { class: 'muted small' }, p.category),
    h('div', { class: 'strong' }, p.productName),
    h('div', { class: 'muted small' }, sub(p)),
    h('div', { class: 'row space mt-s' }, h('span', { class: 'price' }, money(p.listingPrice)),
      h('button', { class: 'btn small', onclick: () => addToCart(p) }, 'Add to cart'))))) : empty('Nothing to suggest yet.'));
  mount(main,
    card(cardHead('Because of what you bought', 'Best sellers in the categories you buy from that you have never ordered.'), grid(r.fromHistory, (p) => `${num(p.unitsSold)} sold`)),
    card(cardHead('Popular near you', 'Most-ordered products in your province over the last 90 days.'), grid(r.nearby, (p) => `${p.ordersNearby} orders in ${p.province}`)));
}

// ---------------------------------------------------------------- addresses
function addresses(main) {
  const form = h('form', {
    class: 'grid4',
    onsubmit: async (e) => {
      e.preventDefault();
      const ok = await attempt(() => api.post(`/api/buyer/${ctx.state.customerID}/addresses`, formData(form), 'Add address'), e.submitter);
      if (!ok) return;
      toast(`Saved ${ok.street}, ${ok.city}.`);
      profile = await api.get(`/api/buyer/${ctx.state.customerID}`, 'Load customer');
      addresses(main);
    },
  },
  field('Street', input({ name: 'street', placeholder: '1151 Richmond St', required: true })),
  field('City', input({ name: 'city', placeholder: 'London', required: true })),
  field('Province', select(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'], { name: 'province' })),
  field('Postal code', input({ name: 'postalCode', placeholder: 'N6A 3K7', maxlength: 7, required: true })),
  h('div', { class: 'filters-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Save address')));

  mount(main, card(cardHead('Saved addresses', 'Configure delivery location: you choose one of these (or a new one) for each order.'),
    table([
      { label: 'Street', key: 'street' },
      { label: 'City', key: 'city' },
      { label: 'Province', key: 'province' },
      { label: 'Postal code', key: 'postalCode' },
      { label: 'Used by', align: 'right', render: (a) => `${a.timesUsed} order${a.timesUsed === 1 ? '' : 's'}` },
      {
        label: '', render: (a) => h('button', {
          class: 'btn ghost small', onclick: async (e) => {
            const ok = await attempt(() => api.del(`/api/buyer/${ctx.state.customerID}/addresses`, a, 'Remove address'), e.currentTarget);
            if (!ok) return;
            toast(`Removed ${a.street}. Past orders keep their own copy of the address.`);
            profile = await api.get(`/api/buyer/${ctx.state.customerID}`, 'Load customer');
            addresses(main);
          },
        }, 'Remove'),
      },
    ], profile.addresses, { emptyText: 'No saved addresses yet.' }),
    h('h3', { class: 'mt' }, 'Add an address'), form));
}
