// Map view: the supply network (factories worldwide, Canadian warehouses
// and the stock flowing between them) and the journey of one order.
import { api } from '../api.js';
import { place } from '../cities.js';
import { productPic } from '../art.js';
import { h, mount, num, fmtDate, fmtDateTime, badge, attempt, card, cardHead, loading, empty, input } from '../ui.js';

const PRODUCT_COLORS = ['#e8590c', '#2b8a3e', '#7048e8', '#c2255c', '#1971c2', '#e67700'];
const EXAMPLES = [
  { id: 5461, label: 'Delivered · factories in China, India and Taiwan' },
  { id: 5487, label: 'Delivered · via a warehouse transfer' },
  { id: 5525, label: 'Shipped · on its way to Winnipeg' },
  { id: 5972, label: 'Processing · waiting for a warehouse' },
];

let ctx;
let map;

export async function render(app, c) {
  ctx = c;
  const side = h('div', { class: 'map-side' });
  const mapBox = h('div', { class: 'map-box' });
  mount(app, h('div', { class: 'map-layout' }, side, mapBox));
  if (map) map.remove();
  map = L.map(mapBox, { preferCanvas: true, worldCopyJump: false, minZoom: 2 }).setView([38, 200], 2);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 12,
  }).addTo(map);
  if (c.section === 'order' && c.arg) return journey(side, Number(c.arg));
  return network(side);
}

function lookupBox(current) {
  const box = input({ placeholder: 'Order ID', type: 'number', min: 1, value: current || '' });
  return card(cardHead('Trace an order', 'From the factory to the customer.'),
    h('form', { class: 'row gap-s', onsubmit: (e) => { e.preventDefault(); if (box.value) ctx.go('map', `order/${box.value}`); } },
      box, h('button', { class: 'btn', type: 'submit' }, 'Trace')),
    h('div', { class: 'legend' }, EXAMPLES.map((x) => h('a', { href: `#/map/order/${x.id}` }, `#${x.id} – ${x.label}`))));
}

function divIcon(cls, size, color) {
  return L.divIcon({ className: '', iconSize: [size, size], html: `<div class="mk ${cls}" style="width:${size}px;height:${size}px;background:${color}"></div>` });
}

// ---------------------------------------------------------------- network
async function network(side) {
  mount(side, lookupBox(), card(null, loading('Loading the network…')));
  const d = await attempt(() => api.get('/api/map/network', 'Supply network'));
  if (!d) return;
  const byId = new Map(d.facilities.map((f) => [f.facilityID, f]));
  const pos = (f) => place({ city: f.city, province: f.province, id: f.facilityID });

  const layers = { factoryFlows: L.layerGroup(), transfers: L.layerGroup(), facilities: L.layerGroup() };
  const maxUnits = Math.max(...d.flows.map((f) => f.units));
  for (const fl of d.flows) {
    const o = byId.get(fl.origin);
    const t = byId.get(fl.destination);
    const fromFactory = o.kind === 'Factory';
    L.polyline([pos(o), pos(t)], {
      color: fromFactory ? '#e8590c' : '#7048e8',
      weight: 0.6 + 3.5 * Math.sqrt(fl.units / maxUnits),
      opacity: fromFactory ? 0.28 : 0.35,
    }).bindTooltip(`${o.facilityName} → ${t.facilityName}<br>${fl.shipments} shipments · ${num(fl.units)} units${fl.inTransit ? ` · ${fl.inTransit} in transit` : ''}`)
      .addTo(fromFactory ? layers.factoryFlows : layers.transfers);
  }
  const maxStock = Math.max(...d.facilities.map((f) => f.unitsInStock));
  for (const f of d.facilities) {
    const size = 9 + 14 * Math.sqrt(f.unitsInStock / maxStock);
    L.marker(pos(f), { icon: f.kind === 'Factory' ? divIcon('mk-factory', size, '#c92a2a') : divIcon('', size, '#1f5fbf') })
      .bindPopup(`<strong>${f.facilityName}</strong><br>${f.city}, ${f.province}, ${f.country}<br>${f.kind} · ${num(f.unitsInStock)} units of ${f.products} products in stock`)
      .addTo(layers.facilities);
  }
  Object.values(layers).forEach((l) => l.addTo(map));

  const toggle = (label, layer, color) => {
    const cb = h('input', { type: 'checkbox', checked: true, onchange: (e) => (e.target.checked ? layer.addTo(map) : layer.remove()) });
    return h('label', { class: 'row gap-s' }, cb, h('span', { class: 'sq', style: { background: color, width: '18px', height: '4px' } }), label);
  };
  const factories = d.facilities.filter((f) => f.kind === 'Factory');
  const countries = [...new Set(factories.map((f) => f.country))];
  const totalShipments = d.flows.reduce((s, f) => s + f.shipments, 0);
  mount(side,
    lookupBox(),
    card(cardHead('Supply network', 'Every shipment between facilities.'),
      h('div', { class: 'legend' },
        h('div', {}, h('span', { class: 'sq', style: { background: '#c92a2a' } }), `Factory (${factories.length}, in ${countries.length} countries)`),
        h('div', {}, h('span', { class: 'dot', style: { background: '#1f5fbf' } }), `Warehouse (${d.facilities.length - factories.length}), size = units in stock`),
        toggle(`Factory → warehouse (${num(d.flows.filter((f) => byId.get(f.origin).kind === 'Factory').length)} routes)`, layers.factoryFlows, '#e8590c'),
        toggle(`Warehouse → warehouse transfers (${num(d.flows.filter((f) => byId.get(f.origin).kind !== 'Factory').length)} routes)`, layers.transfers, '#7048e8')),
      h('p', { class: 'muted small' }, `${num(totalShipments)} shipments in total. Line width shows the units moved. Hover a line or click a facility for details.`)),
    card('Factories by country', h('div', { class: 'legend' }, countries.map((c) => h('div', {}, `${c}: ${factories.filter((f) => f.country === c).map((f) => f.city).join(', ')}`)))));
}

// ---------------------------------------------------------------- journey
const daysBetween = (a, b) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000;

async function journey(side, orderID) {
  mount(side, lookupBox(orderID), card(null, loading('Tracing the order…')));
  const d = await attempt(() => api.get(`/api/map/order/${orderID}`, `Journey of order #${orderID}`));
  if (!d) return mount(side, lookupBox(orderID), card(null, empty('Order not found.')));
  const o = d.order;
  const fac = new Map(d.facilities.map((f) => [f.facilityID, f]));
  const pos = (id) => { const f = fac.get(id); return place({ city: f.city, province: f.province, id }); };
  const customer = place({ city: o.city, province: o.province });
  const points = [customer];
  const events = [];

  // customer
  L.marker(customer, { icon: divIcon('', 18, '#212529') }).bindPopup(`<strong>Customer</strong><br>${o.street}, ${o.city}, ${o.province}`).addTo(map);

  // each product's path from the factory to the shipping warehouse
  d.lines.forEach((line, i) => {
    const color = PRODUCT_COLORS[i % PRODUCT_COLORS.length];
    line.color = color;
    for (const leg of line.legs) {
      const a = pos(leg.originFacilityID);
      const b = pos(leg.destinationFacilityID);
      points.push(a, b);
      L.polyline([a, b], { color, weight: 3.5, opacity: 0.85 })
        .bindTooltip(`${line.productName}: ${fac.get(leg.originFacilityID).facilityName} → ${fac.get(leg.destinationFacilityID).facilityName}<br>${leg.quantity} units by ${leg.carrierName}`)
        .addTo(map);
      events.push({ when: leg.timeSent, kind: 'done', title: `${line.productName} leaves ${fac.get(leg.originFacilityID).facilityName}`, sub: `${leg.quantity} units by ${leg.carrierName} · shipment #${leg.shipmentID}`, color });
      events.push({ when: leg.timeArrived, kind: 'done', title: `Arrives at ${fac.get(leg.destinationFacilityID).facilityName}`, sub: `${Math.round(daysBetween(leg.timeSent, leg.timeArrived))} days in transit`, color });
      if (leg.originKind === 'Factory') {
        const f = fac.get(leg.originFacilityID);
        L.marker(a, { icon: divIcon('mk-factory', 16, '#c92a2a') })
          .bindPopup(`<strong>${f.facilityName}</strong><br>${f.city}, ${f.country}${line.purchase ? `<br>Bought ${num(line.purchase.quantityPurchased)} units on ${fmtDate(line.purchase.purchaseDate)}` : ''}`)
          .addTo(map);
      }
    }
    if (line.purchase) {
      const f = fac.get(line.legs[0].originFacilityID);
      events.push({ when: line.purchase.purchaseDate, kind: 'done', title: `${line.productName} bought from ${f.facilityName}`, sub: `${f.city}, ${f.country} · ${num(line.purchase.quantityPurchased)} units · purchase #${line.purchase.purchaseID}`, color });
    }
  });

  events.push({ when: o.orderDate, kind: 'done', title: `Order #${o.orderID} placed`, sub: `${o.deliveryTier} delivery to ${o.city}` });

  // the last mile: warehouse -> customer
  let positionNote = null;
  if (o.storageID) {
    const w = pos(o.storageID);
    points.push(w);
    L.marker(w, { icon: divIcon('', 18, '#1f5fbf') }).bindPopup(`<strong>${o.warehouse}</strong><br>shipped order #${o.orderID}`).addTo(map);
    const delivered = o.status === 'Delivered';
    L.polyline([w, customer], { color: '#212529', weight: 4, dashArray: delivered ? null : '8 8', opacity: 0.9 }).addTo(map);
    events.push({ when: o.timeSent, kind: 'done', title: `Shipped from ${o.warehouse}`, sub: `${o.carrierName} · tracking ${o.trackingNumber}` });
    if (delivered) {
      events.push({ when: o.actualDeliveryDate, kind: 'done', title: 'Delivered', sub: o.actualDeliveryDate > o.estimatedDeliveryDate ? `late: expected ${fmtDate(o.estimatedDeliveryDate)}` : `on time (expected ${fmtDate(o.estimatedDeliveryDate)})` });
    } else {
      // estimated position: how far along the last leg it should be by now,
      // using the same travel times as the day simulation (routes/simulate.js):
      // same city 0 days, same province 1, further 3
      const travel = o.warehouseCity === o.city ? 0.5 : o.warehouseProvince === o.province ? 1 : 3;
      const f = Math.min(0.92, Math.max(0.08, daysBetween(o.timeSent, d.today) / travel));
      const est = [w[0] + (customer[0] - w[0]) * f, w[1] + (customer[1] - w[1]) * f];
      L.marker(est, { icon: L.divIcon({ className: '', iconSize: [18, 18], html: '<div class="mk-pulse" style="width:18px;height:18px"></div>' }) })
        .bindTooltip(`Estimated position (${Math.round(f * 100)}% of the way)`, { permanent: true, direction: 'top', offset: [0, -10] }).addTo(map);
      positionNote = `With ${o.carrierName}. The database stores when it left and when it is due, not live GPS, so the dot is placed ${Math.round(f * 100)}% of the way along the route.`;
      events.push({ when: d.today, kind: 'now', title: 'In transit (today)', sub: `with ${o.carrierName}` });
      events.push({ when: o.estimatedDeliveryDate, kind: 'todo', title: 'Expected delivery', sub: o.estimatedDeliveryDate < d.today ? 'overdue' : '' });
    }
  } else {
    // not shipped yet: show the warehouses that could ship it right now
    const cand = await attempt(() => api.get(`/api/ops/orders/${orderID}/warehouses`, 'Warehouses that can ship'));
    for (const w of (cand?.warehouses || [])) {
      const p = place({ city: w.city, province: w.province, id: w.facilityID });
      points.push(p);
      L.marker(p, { icon: divIcon('', 14, '#2b8a3e') }).bindPopup(`<strong>${w.facilityName}</strong><br>has every product · ${w.distance}`).addTo(map);
      L.polyline([p, customer], { color: '#2b8a3e', weight: 2, dashArray: '4 6', opacity: 0.6 }).addTo(map);
    }
    positionNote = cand?.warehouses?.length
      ? `Being assembled. Green: the ${cand.warehouses.length} warehouse${cand.warehouses.length > 1 ? 's' : ''} that hold every product and could ship it.`
      : 'Being assembled. No single warehouse holds every product yet.';
    events.push({ when: d.today, kind: 'now', title: 'Processing (today)', sub: 'waiting to be assembled at a warehouse' });
    events.push({ when: o.estimatedDeliveryDate, kind: 'todo', title: 'Expected delivery', sub: o.estimatedDeliveryDate < d.today ? 'overdue' : '' });
  }

  map.fitBounds(L.latLngBounds(points).pad(0.15), { maxZoom: 6 });

  events.sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : 0));
  mount(side,
    lookupBox(orderID),
    card(cardHead(`Order #${o.orderID}`, `${o.deliveryTier} to ${o.city}, ${o.province}`, badge(o.status)),
      positionNote ? h('p', { class: 'small' }, positionNote) : null,
      h('div', { class: 'col', style: { gap: '8px' } }, d.lines.map((l) => h('div', { class: 'with-pic' },
        productPic(l, 'sm'),
        h('div', { style: { flex: 1 } },
          h('div', { class: 'small strong' }, `${l.quantity} × ${l.productName}`),
          h('div', { class: 'muted small' }, l.legs.length ? `${l.legs.length} leg${l.legs.length > 1 ? 's' : ''} on the map` : 'route not traced')),
        h('span', { style: { width: '22px', height: '5px', borderRadius: '3px', background: l.color } })))),
      h('div', { class: 'row gap-s' },
        h('button', { class: 'btn ghost small', onclick: () => ctx.go('buyer', `track/${o.orderID}`) }, 'Tracking page'),
        h('button', { class: 'btn ghost small', onclick: () => ctx.go('map') }, 'Whole network'))),
    card('Timeline', h('ol', { class: 'timeline' }, events.map((e) => h('li', { class: e.kind },
      h('div', { class: 'strong small' }, e.title),
      h('div', { class: 'muted small' }, `${e.when.length > 10 ? fmtDateTime(e.when) : fmtDate(e.when)}${e.sub ? ` · ${e.sub}` : ''}`))))));
}
