// Buyer view: shop (search + cart + checkout), order history with refunds,
// package tracking, recommendations and saved addresses.
import { api, qs } from '../api.js';
import { productPic } from '../art.js';
import {
  h, mount, money, num, fmtDate, fmtDateTime, addDays, badge, toast, attempt, card, loading, empty,
  field, input, select, formData, sectionNav, picker,
} from '../ui.js';

const SECTIONS = [
  { id: 'shop', label: 'Shop' },
  { id: 'orders', label: 'My orders' },
  { id: 'track', label: 'Track a package' },
  { id: 'recommended', label: 'For you' },
  { id: 'addresses', label: 'Addresses' },
];

const ICONS = {
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>',
  cart: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>',
  Processing: '<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 2 3 6.5v11L12 22l9-4.5v-11z"/><path d="M3 6.5 12 11l9-4.5M12 11v11"/></svg>',
  Shipped: '<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 6h11v10H2zM13 9h4l3 3v4h-7z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  Delivered: '<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/><path d="m9 13 2 2 4-4"/></svg>',
};
const icon = (name) => h('span', { html: ICONS[name], style: { display: 'inline-flex' } });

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
  mount(app, h('div', { class: 'narrow' }, card(null,
    h('div', { class: 'page-title' }, h('div', {}, h('h1', {}, 'Who is shopping?'), h('p', {}, 'Pick a customer to shop as.'))),
    picker({
      placeholder: 'Search by name or customer number',
      load: (term) => api.get(`/api/customers${qs({ q: term })}`, 'Search customers'),
      describe: (r) => ({ id: r.customerID, title: `${r.firstName} ${r.lastName}`, sub: `#${r.customerID} · ${r.orders} orders` }),
      onPick: (r) => { ctx.state.customerID = r.customerID; ctx.state.cart = {}; ctx.saveState(); render(app, ctx); },
    }))));
}

function pageTitle(title, subtitle, ...actions) {
  return h('div', { class: 'page-title' }, h('div', {}, h('h1', {}, title), subtitle ? h('p', {}, subtitle) : null), h('div', { class: 'row gap-s' }, ...actions));
}

function renderShell(app, section, prof) {
  const main = h('div', { class: 'main' });
  const side = h('aside', { class: 'side' },
    prof ? h('div', { class: 'persona' },
      h('div', { class: 'avatar' }, prof.customer.firstName[0] + prof.customer.lastName[0]),
      h('div', {},
        h('div', { class: 'persona-name' }, `${prof.customer.firstName} ${prof.customer.lastName}`),
        h('div', { class: 'muted small' }, `Customer #${prof.customer.customerID}`)),
      h('button', { class: 'btn ghost small', onclick: () => { ctx.state.customerID = null; ctx.state.cart = {}; ctx.saveState(); render(app, ctx); } }, 'Switch'))
      : h('div', { class: 'persona' }, h('button', { class: 'btn ghost small', onclick: () => ctx.go('buyer', 'shop') }, 'Shop as a customer')),
    sectionNav(SECTIONS, section, (id) => ctx.go('buyer', id)),
    prof ? h('div', { id: 'cartBtnSlot' }) : null);
  mount(app, h('div', { class: 'layout' }, side, main));
  if (prof) refreshCartButton();
  ({ shop, orders, track, recommended, addresses })[section](main);
}

// ---------------------------------------------------------------- product cards
function productCard(p, city) {
  const out = p.available !== undefined && p.available <= 0;
  return h('article', { class: `product ${out ? 'out' : ''}` },
    productPic(p, 'lg'),
    h('div', { class: 'tags' },
      out ? badge('Out of stock', 'red') : null,
      city && p.sameDay ? badge('Same-Day', 'green') : null,
      p.timesOrdered > 100 ? badge('Popular', 'violet') : null),
    h('div', { class: 'product-name' }, p.listingName && p.listingName !== p.productName ? p.listingName : p.productName),
    h('div', { class: 'product-meta' }, p.supplierName ? `by ${p.supplierName}` : p.category),
    h('div', { class: 'product-foot' },
      h('span', { class: 'price' }, money(p.listingPrice)),
      h('button', { class: 'btn icon-btn', title: 'Add to cart', disabled: out, onclick: () => addToCart(p) }, icon('plus'))));
}

// ---------------------------------------------------------------- cart
function cartItems() {
  return Object.values(ctx.state.cart);
}

function refreshCartButton() {
  const slot = document.getElementById('cartBtnSlot');
  if (!slot) return;
  const items = cartItems();
  const count = items.reduce((n, i) => n + i.quantity, 0);
  mount(slot, h('button', { class: 'cart-btn', onclick: openCart },
    h('span', { class: 'row gap-s' }, icon('cart'), h('strong', {}, 'Cart')),
    h('span', { class: 'cart-count' }, String(count))));
}

function addToCart(product, quantity = 1) {
  const existing = ctx.state.cart[product.productID];
  const q = (existing ? existing.quantity : 0) + quantity;
  if (product.available !== undefined && q > product.available) {
    toast(`Only ${product.available} of ${product.productName} available.`, 'error');
    return;
  }
  ctx.state.cart[product.productID] = { product, quantity: q };
  refreshCartButton();
  toast(`Added ${product.productName} to your cart.`);
}

function drawer() {
  let d = document.getElementById('cartDrawer');
  if (!d) {
    const backdrop = h('div', { class: 'drawer-backdrop', id: 'cartBackdrop', onclick: closeCart });
    d = h('aside', { class: 'drawer', id: 'cartDrawer', 'aria-label': 'Cart' });
    document.body.append(backdrop, d);
  }
  return d;
}
function closeCart() {
  document.getElementById('cartDrawer')?.classList.remove('open');
  document.getElementById('cartBackdrop')?.classList.remove('open');
}

function openCart() {
  const d = drawer();
  const L = ctx.state.lookups;
  const items = cartItems();
  const addresses = profile.addresses;
  const rerender = () => { refreshCartButton(); openCart(); };

  const head = h('div', { class: 'drawer-head' }, h('h2', {}, 'Your cart'), h('button', { class: 'btn ghost small', onclick: closeCart }, 'Close'));
  if (!items.length) {
    mount(d, head, h('div', { class: 'drawer-body' }, empty('Your cart is empty.')));
  } else {
    const addrChoice = select([
      ...addresses.map((a, i) => ({ value: String(i), label: `${a.street}, ${a.city}` })),
      { value: 'new', label: '+ New address' },
    ], { name: 'address' });
    const newAddr = h('div', { class: 'grid2 hidden' },
      field('Street', input({ name: 'street', placeholder: '1151 Richmond St' })),
      field('City', input({ name: 'city', placeholder: 'London' })),
      field('Province', select(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'], { name: 'province' })),
      field('Postal code', input({ name: 'postalCode', placeholder: 'N6A 3K7', maxlength: 7 })));
    addrChoice.addEventListener('change', () => newAddr.classList.toggle('hidden', addrChoice.value !== 'new'));
    if (!addresses.length) { addrChoice.value = 'new'; newAddr.classList.remove('hidden'); }

    const itemsTotal = items.reduce((s, i) => s + i.product.listingPrice * i.quantity, 0);
    const totalEl = h('span', {});
    const tierCards = h('div', { class: 'tiers' }, L.tiers.map((t, idx) => h('label', { class: 'tier' },
      h('input', { type: 'radio', name: 'tier', value: t.deliveryTier, checked: idx === 0, onchange: () => showTotal() }),
      h('div', { style: { flex: 1 } },
        h('div', { class: 'strong' }, t.deliveryTier),
        h('div', { class: 'muted small' }, `Arrives by ${fmtDate(addDays(L.today, t.deliveryDays))}`)),
      h('strong', {}, money(t.shippingFee)))));

    const form = h('form', { id: 'checkoutForm', onsubmit: (e) => placeOrder(e, form) },
      h('div', { class: 'drawer-body' },
        h('div', { class: 'col' }, items.map((i) => h('div', { class: 'cart-line' },
          productPic(i.product, 'sm'),
          h('div', { class: 'grow' }, h('div', { class: 'strong small' }, i.product.productName), h('div', { class: 'muted small' }, money(i.product.listingPrice))),
          input({ type: 'number', min: 1, max: 20, value: i.quantity, class: 'input qty', 'aria-label': 'Quantity', onchange: (e) => { i.quantity = Math.max(1, Math.min(20, Number(e.target.value) || 1)); rerender(); } }),
          h('button', { class: 'btn ghost small', type: 'button', title: 'Remove', onclick: () => { delete ctx.state.cart[i.product.productID]; rerender(); } }, '✕')))),
        field('Deliver to', addrChoice), newAddr,
        h('div', {}, h('div', { class: 'field-label' }, 'Delivery speed'), tierCards,
          h('p', { class: 'muted small mt-s' }, 'Same-Day needs a warehouse in your city that has everything in the cart.'))),
      h('div', { class: 'drawer-foot' },
        h('div', { class: 'line-total muted' }, h('span', {}, 'Items'), h('span', {}, money(itemsTotal))),
        h('div', { class: 'line-total big' }, h('span', {}, 'Total'), totalEl),
        h('button', { class: 'btn primary full', type: 'submit' }, 'Place order')));
    function showTotal() {
      const tier = L.tiers.find((t) => t.deliveryTier === (form.querySelector('input[name=tier]:checked') || {}).value) || L.tiers[0];
      totalEl.textContent = money(itemsTotal + tier.shippingFee);
    }
    mount(d, head, form);
    showTotal();
  }
  d.classList.add('open');
  document.getElementById('cartBackdrop').classList.add('open');
}

async function placeOrder(e, form) {
  e.preventDefault();
  const f = formData(form);
  const address = f.address === 'new'
    ? { street: f.street, city: f.city, province: f.province, postalCode: f.postalCode }
    : profile.addresses[Number(f.address)];
  const items = cartItems();
  const result = await attempt(() => api.post(`/api/buyer/${ctx.state.customerID}/orders`, {
    tier: f.tier, address, items: items.map((i) => ({ productID: i.product.productID, quantity: i.quantity })),
  }, 'Place order'), e.submitter);
  if (!result) return;
  ctx.state.cart = {};
  closeCart();
  toast(`Order #${result.orderID} placed.`);
  ctx.go('buyer', `orders/${result.orderID}/new`);
}

// ---------------------------------------------------------------- shop
function shop(main) {
  const L = ctx.state.lookups;
  const results = h('div', { class: 'col' }, loading());
  let category = '';
  const searchBox = input({ name: 'q', placeholder: 'Search products, brands…', type: 'search' });
  const sort = select([
    { value: 'popular', label: 'Most popular' }, { value: 'price_asc', label: 'Price: low to high' },
    { value: 'price_desc', label: 'Price: high to low' }, { value: 'newest', label: 'Newest' }], { name: 'sort', style: { width: 'auto' } });
  const addrSelect = select([
    ...profile.addresses.map((a, i) => ({ value: String(i), label: `${a.city} (${a.street})` })),
    { value: '', label: "Don't check" },
  ], { name: 'deliverTo' });
  const more = h('div', { class: 'more-filters hidden' },
    field('Min price', input({ name: 'minPrice', type: 'number', min: 0, step: '0.01', placeholder: '0' })),
    field('Max price', input({ name: 'maxPrice', type: 'number', min: 0, step: '0.01', placeholder: 'Any' })),
    field('Supplier', input({ name: 'supplier', placeholder: 'Name contains…' })),
    field('Availability', select([{ value: 'any', label: 'Any' }, { value: 'in', label: 'In stock' }, { value: 'out', label: 'Out of stock' }], { name: 'stock' })),
    field('Same-Day to', addrSelect));
  const form = h('form', { class: 'col', onsubmit: (e) => { e.preventDefault(); search(); } },
    h('div', { class: 'shop-bar' },
      h('div', { class: 'search' }, icon('search'), searchBox),
      sort,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => more.classList.toggle('hidden') }, 'Filters'),
      h('button', { class: 'btn', type: 'submit' }, 'Search')),
    more);
  sort.addEventListener('change', search);
  const chips = h('div', { class: 'chips' }, ['', ...L.categories].map((c) => h('button', {
    class: `chip ${c === category ? 'active' : ''}`, type: 'button',
    onclick: (e) => { category = c; chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('active')); e.currentTarget.classList.add('active'); search(); },
  }, c || 'All')));

  async function search() {
    const f = formData(form);
    const addr = profile.addresses[Number(f.deliverTo)];
    mount(results, loading('Searching…'));
    const rows = await attempt(() => api.get(`/api/buyer/products${qs({ ...f, deliverTo: undefined, category, city: addr ? addr.city : '' })}`, 'Product search'));
    if (!rows) return mount(results, empty('Search failed.'));
    mount(results,
      h('div', { class: 'results-head' },
        h('span', {}, `${rows.length}${rows.length === 60 ? '+' : ''} products`),
        addr ? h('span', {}, 'Same-Day badges are for ', h('strong', {}, addr.city)) : null),
      rows.length ? h('div', { class: 'products' }, rows.map((p) => productCard(p, addr && addr.city))) : empty('No products match.'));
  }

  mount(main, pageTitle('Shop', `Hi ${profile.customer.firstName}, what are you looking for?`), form, chips, results);
  search();
}

// ---------------------------------------------------------------- orders
function orders(main) {
  const list = h('div', { class: 'col' }, loading());
  const highlight = parseInt(ctx.arg, 10) || null;
  const justPlaced = /\/new$/.test(ctx.arg || '');
  let status = '';
  const form = h('form', { class: 'shop-bar', onsubmit: (e) => { e.preventDefault(); load(); } },
    h('div', { class: 'search' }, icon('search'), input({ name: 'product', placeholder: 'Search by product…', type: 'search' })),
    input({ type: 'date', name: 'from', title: 'From', style: { width: 'auto' } }),
    input({ type: 'date', name: 'to', title: 'To', style: { width: 'auto' } }),
    h('button', { class: 'btn', type: 'submit' }, 'Filter'));
  const chips = h('div', { class: 'chips' }, ['', 'Processing', 'Shipped', 'Delivered', 'Refunded'].map((s) => h('button', {
    class: `chip ${s === status ? 'active' : ''}`, type: 'button',
    onclick: (e) => { status = s; chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('active')); e.currentTarget.classList.add('active'); load(); },
  }, s || 'All orders')));

  async function load() {
    mount(list, loading());
    const rows = await attempt(() => api.get(`/api/buyer/${ctx.state.customerID}/orders${qs({ ...formData(form), status })}`, 'Order history'));
    if (!rows) return mount(list, empty('Could not load orders.'));
    mount(list, rows.length ? rows.map((o) => orderCard(o, o.orderID === highlight, load, justPlaced)) : empty('No orders match.'));
    const hl = list.querySelector('.order-card.highlight');
    if (hl) hl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  mount(main, pageTitle('My orders'), form, chips, list);
  load();
}

function progress(status) {
  const step = { Processing: 1, Shipped: 2, Delivered: 3 }[status];
  return h('div', { class: 'col', style: { gap: '6px' } },
    h('div', { class: 'progress' }, [1, 2, 3].map((i) => h('div', { class: i <= step ? 'on' : '' }))),
    h('div', { class: 'progress-labels' }, ['Ordered', 'Shipped', 'Delivered'].map((l, i) => h('span', { class: i < step ? 'on' : '' }, l))));
}

function orderCard(o, highlighted, reload, justPlaced) {
  const details = h('div', { class: highlighted ? '' : 'hidden' });
  const canRefund = o.status === 'Delivered' && o.refundState !== 'Refunded';
  const thumbs = h('div', { class: 'thumbs' }, o.lines.slice(0, 3).map((l) => productPic(l, 'sm')),
    o.lines.length > 3 ? h('div', { class: 'more' }, `+${o.lines.length - 3}`) : null);
  const refundBox = h('div', {});
  mount(details, h('div', { class: 'order-lines' },
    o.lines.map((l) => h('div', { class: 'order-line' },
      productPic(l, 'xs'),
      h('div', { class: 'grow' }, h('div', { class: 'small strong' }, l.productName), h('div', { class: 'muted small' }, `${l.quantity} × ${money(l.unitPriceAtPurchase)}${l.refunded ? ` · ${l.refunded} refunded` : ''}`)),
      h('span', { class: 'small' }, money(l.quantity * l.unitPriceAtPurchase)))),
    h('div', { class: 'muted small' }, `Shipping ${money(o.shippingFee)} · ${o.deliveryTier} to ${o.street}, ${o.city} ${o.province} ${o.postalCode}${o.trackingNumber ? ` · tracking ${o.trackingNumber}` : ''}`)),
  refundBox);

  return h('article', { class: `order-card ${highlighted ? 'highlight' : ''}` },
    h('div', { class: 'order-top' },
      thumbs,
      h('div', { class: 'grow' },
        h('div', { class: 'row gap-s' }, h('strong', {}, `Order #${o.orderID}`), o.refundState ? badge(o.refundState) : null, highlighted && justPlaced ? badge('Just placed', 'violet') : null),
        h('div', { class: 'muted small' }, `Placed ${fmtDate(o.orderDate)} · ${o.actualDeliveryDate ? `delivered ${fmtDate(o.actualDeliveryDate)}` : `arrives by ${fmtDate(o.estimatedDeliveryDate)}`}`)),
      h('div', { class: 'order-total' }, h('div', { class: 'amount' }, money(o.orderTotal)), o.refundedAmount ? h('div', { class: 'muted small' }, `${money(o.refundedAmount)} refunded`) : null)),
    progress(o.status),
    h('div', { class: 'order-actions' },
      h('button', { class: 'btn ghost small', onclick: () => details.classList.toggle('hidden') }, 'Details'),
      h('button', { class: 'btn ghost small', onclick: () => ctx.go('buyer', `track/${o.orderID}`) }, 'Track'),
      h('button', { class: 'btn ghost small', onclick: () => ctx.go('map', `order/${o.orderID}`) }, 'Journey map'),
      canRefund ? h('button', { class: 'btn small', onclick: () => { details.classList.remove('hidden'); mount(refundBox, refundForm(o, reload)); } }, 'Refund') : null),
    details);
}

function refundForm(o, reload) {
  const lines = o.lines.filter((l) => l.refunded < l.quantity);
  const reason = select(['Item arrived damaged', 'Wrong item received', 'Item not as described', 'Defective on arrival', 'Arrived too late', 'No longer needed'], { name: 'reason' });
  const qtyInputs = lines.map((l) => ({ line: l, el: input({ type: 'number', min: 0, max: l.quantity - l.refunded, value: 0, class: 'input qty', 'aria-label': `Units of ${l.productName} to refund` }) }));
  async function submit(body, btn) {
    const r = await attempt(() => api.post(`/api/buyer/${ctx.state.customerID}/orders/${o.orderID}/refunds`, { reason: reason.value, ...body }, 'Refund'), btn);
    if (!r) return;
    toast('Refund done. The money is on its way back to you.');
    reload();
  }
  return h('div', { class: 'refund mt' },
    h('div', { class: 'row space' }, h('strong', {}, 'Request a refund'), h('div', { style: { width: '240px' } }, reason)),
    qtyInputs.map((x) => h('div', { class: 'order-line' },
      productPic(x.line, 'xs'),
      h('div', { class: 'grow small' }, x.line.productName, h('span', { class: 'muted' }, ` · up to ${x.line.quantity - x.line.refunded}`)),
      x.el)),
    h('div', { class: 'row gap-s' },
      h('button', {
        class: 'btn', onclick: (e) => {
          const items = qtyInputs.map((x) => ({ productID: x.line.productID, quantity: Number(x.el.value) || 0 })).filter((x) => x.quantity > 0);
          if (!items.length) return toast('Enter how many units to refund.', 'error');
          submit({ items }, e.currentTarget);
        },
      }, 'Refund selected'),
      h('button', { class: 'btn ghost', onclick: (e) => submit({ wholeOrder: true }, e.currentTarget) }, 'Refund whole order')));
}

// ---------------------------------------------------------------- track
function track(main) {
  const out = h('div', { class: 'col' });
  const box = input({ name: 'q', placeholder: 'Order number or tracking number', value: ctx.arg || '', type: 'search' });
  const form = h('form', { class: 'shop-bar', onsubmit: (e) => { e.preventDefault(); run(); } },
    h('div', { class: 'search' }, icon('search'), box), h('button', { class: 'btn', type: 'submit' }, 'Track'));
  async function run() {
    if (!box.value.trim()) return;
    mount(out, loading());
    const rows = await attempt(() => api.get(`/api/track${qs({ q: box.value.trim() })}`, 'Track package'));
    mount(out, rows ? rows.map(trackCard) : empty('Nothing found.'));
  }
  mount(main, pageTitle('Track a package', 'Try 5752 or 1Z885980985854'), form, out);
  if (box.value) run();
}

function trackCard(t) {
  const late = t.actualDeliveryDate ? t.actualDeliveryDate > t.estimatedDeliveryDate : t.estimatedDeliveryDate < ctx.state.lookups.today;
  const headline = {
    Processing: 'Being prepared',
    Shipped: `On its way${late ? ' (running late)' : ''}`,
    Delivered: `Delivered${late ? ' (late)' : ''}`,
  }[t.status];
  const sub = t.status === 'Delivered' ? `on ${fmtDate(t.actualDeliveryDate)}` : `Expected by ${fmtDate(t.estimatedDeliveryDate)}`;
  return card(null,
    h('div', { class: 'track-hero' },
      h('div', { class: `track-icon ${t.status}` }, icon(t.status)),
      h('div', { style: { flex: 1 } },
        h('div', { class: 'muted small' }, `Order #${t.orderID}${t.trackingNumber ? ` · ${t.trackingNumber}` : ''}`),
        h('div', { class: 'track-status' }, headline),
        h('div', { class: 'muted' }, `${sub} · ${t.deliveryTier} to ${t.city}, ${t.province}`)),
      h('button', { class: 'btn ghost small', onclick: () => ctx.go('map', `order/${t.orderID}`) }, 'See the journey')),
    progress(t.status),
    h('div', { class: 'grid3 small' },
      h('div', {}, h('div', { class: 'muted' }, 'Ordered'), fmtDate(t.orderDate)),
      h('div', {}, h('div', { class: 'muted' }, 'Shipped'), t.timeSent ? `${fmtDateTime(t.timeSent)}, ${t.shippedFrom}` : 'Not yet'),
      h('div', {}, h('div', { class: 'muted' }, 'Carrier'), t.carrierName
        ? h('span', {}, `${t.carrierName} · `, h('a', { href: t.trackingWebsite, target: '_blank', rel: 'noopener' }, 'their tracking page'))
        : 'Assigned when it ships')));
}

// ---------------------------------------------------------------- recommended
async function recommended(main) {
  mount(main, loading());
  const r = await attempt(() => api.get(`/api/buyer/${ctx.state.customerID}/recommendations`, 'Recommendations'));
  if (!r) return mount(main, empty('Could not load recommendations.'));
  const grid = (rows) => (rows.length ? h('div', { class: 'products' }, rows.map((p) => productCard(p))) : empty('Nothing to suggest yet.'));
  mount(main,
    pageTitle('Picked for you', 'Best sellers in the categories you buy from, that you have not bought yet.'),
    grid(r.fromHistory),
    h('div', { class: 'page-title mt' }, h('div', {}, h('h1', { style: { fontSize: '20px' } }, 'Popular near you'), h('p', {}, 'Most ordered in your province in the last 90 days.'))),
    grid(r.nearby));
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
  h('div', {}, h('button', { class: 'btn', type: 'submit' }, 'Save address')));

  mount(main,
    pageTitle('Addresses', 'Pick one of these when you check out.'),
    profile.addresses.length ? h('div', { class: 'cards' }, profile.addresses.map((a) => h('div', { class: 'pcard' },
      h('div', { class: 'strong' }, a.street),
      h('div', { class: 'muted' }, `${a.city}, ${a.province} ${a.postalCode}`),
      h('div', { class: 'row space mt-s' },
        h('span', { class: 'muted small' }, `Used for ${a.timesUsed} order${a.timesUsed === 1 ? '' : 's'}`),
        h('button', {
          class: 'btn ghost small', onclick: async (e) => {
            const ok = await attempt(() => api.del(`/api/buyer/${ctx.state.customerID}/addresses`, a, 'Remove address'), e.currentTarget);
            if (!ok) return;
            toast(`Removed ${a.street}.`);
            profile = await api.get(`/api/buyer/${ctx.state.customerID}`, 'Load customer');
            addresses(main);
          },
        }, 'Remove'))))) : empty('No saved addresses yet.'),
    card('Add an address', form));
}
