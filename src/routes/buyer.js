// Buyer (customer) features: product search, saved addresses, placing an
// order, order history, refunds and recommendations.
const express = require('express');
const { route, bad, notFound, int, num, text, date, oneOf } = require('./common');

const router = express.Router();

const PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
const POSTAL = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] ?\d[ABCEGHJ-NPRSTV-Z]\d$/i;

// Units of each product that can still be sold: what the warehouses hold,
// minus what Processing orders have already claimed (stock only leaves a
// warehouse when an order ships). Used by search and by ordering.
const AVAILABLE_SQL = `
  SELECT p.productID,
         COALESCE(st.units, 0) - COALESCE(pend.units, 0) AS available
  FROM Product p
  LEFT JOIN (SELECT i.productID, SUM(i.quantityAvailable) AS units
             FROM Inventory i
             JOIN Storage w ON w.facilityID = i.facilityID
             GROUP BY i.productID) AS st ON st.productID = p.productID
  LEFT JOIN (SELECT oc.productID, SUM(oc.quantity) AS units
             FROM OrderContains oc
             JOIN Orders o ON o.orderID = oc.orderID
             WHERE o.shipmentID IS NULL
             GROUP BY oc.productID) AS pend ON pend.productID = p.productID`;

async function requireCustomer(q, cid) {
  const rows = await q('SELECT customerID, firstName, lastName, email, phoneNumber FROM Customer WHERE customerID = ?', [cid]);
  if (!rows.length) throw notFound(`Customer ${cid} does not exist.`);
  return rows[0];
}

// ---------------------------------------------------------------- search
// Product Search and Filtering: keyword, category, price range, supplier and
// availability; sort by price, popularity or newest; and whether each product
// can be delivered Same-Day to the chosen city (a warehouse there has it).
router.get('/products', route(async (req, { q }) => {
  const kw = text(req.query.q, 'Keyword', { optional: true, max: 100 });
  const category = text(req.query.category, 'Category', { optional: true, max: 100 });
  const minPrice = num(req.query.minPrice, 'Minimum price', { optional: true, max: 100000 });
  const maxPrice = num(req.query.maxPrice, 'Maximum price', { optional: true, max: 100000 });
  const supplier = text(req.query.supplier, 'Supplier', { optional: true, max: 100 });
  const stock = oneOf(req.query.stock, 'Availability', ['any', 'in', 'out'], 'any');
  const sort = oneOf(req.query.sort, 'Sort', ['price_asc', 'price_desc', 'popular', 'newest'], 'popular');
  const city = text(req.query.city, 'City', { optional: true, max: 100 });
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) throw bad('Minimum price is above maximum price.');

  const where = [];
  const params = [city || ''];
  if (kw) {
    where.push('(p.productName LIKE ? OR p.listingName LIKE ? OR p.brand LIKE ? OR p.category LIKE ?)');
    params.push(...Array(4).fill(`%${kw}%`));
  }
  if (category) { where.push('p.category = ?'); params.push(category); }
  if (minPrice !== null) { where.push('p.listingPrice >= ?'); params.push(minPrice); }
  if (maxPrice !== null) { where.push('p.listingPrice <= ?'); params.push(maxPrice); }
  if (supplier) { where.push('s.supplierName LIKE ?'); params.push(`%${supplier}%`); }
  if (stock === 'in') where.push('av.available > 0');
  if (stock === 'out') where.push('av.available <= 0');
  const order = {
    price_asc: 'p.listingPrice ASC',
    price_desc: 'p.listingPrice DESC',
    popular: 'timesOrdered DESC, p.productID',
    newest: 'p.listingDate DESC, p.productID DESC',
  }[sort];

  return q(`
    SELECT p.productID, p.productName, p.listingName, p.category, p.brand,
           p.listingPrice, p.listingDate,
           s.supplierID, s.supplierName,
           GREATEST(av.available, 0) AS available,
           COALESCE(pop.timesOrdered, 0) AS timesOrdered,
           CASE WHEN EXISTS (SELECT 1
                             FROM Inventory i
                             JOIN Storage w  ON w.facilityID = i.facilityID
                             JOIN Facility f ON f.facilityID = i.facilityID
                             WHERE i.productID = p.productID
                               AND i.quantityAvailable > 0
                               AND f.city = ?)
                THEN 1 ELSE 0 END AS sameDay
    FROM ActiveProductCatalog p
    JOIN Supplier s ON s.supplierID = p.supplierID
    JOIN (${AVAILABLE_SQL}) AS av ON av.productID = p.productID
    LEFT JOIN (SELECT productID, COUNT(*) AS timesOrdered
               FROM OrderContains GROUP BY productID) AS pop ON pop.productID = p.productID
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${order}
    LIMIT 60`, params);
}));

// ---------------------------------------------------------------- profile
router.get('/:cid', route(async (req, { q }) => {
  const cid = int(req.params.cid, 'Customer ID');
  const customer = await requireCustomer(q, cid);
  const addresses = await q(`
    SELECT a.street, a.city, a.province, a.postalCode,
           (SELECT COUNT(*) FROM Orders o
            WHERE o.customerID = a.customerID AND o.street = a.street AND o.city = a.city
              AND o.province = a.province AND o.postalCode = a.postalCode) AS timesUsed
    FROM CustomerAddress a
    WHERE a.customerID = ?
    ORDER BY a.city, a.street`, [cid]);
  return { customer, addresses };
}));

function readAddress(body) {
  return {
    street: text(body.street, 'Street', { max: 255 }),
    city: text(body.city, 'City', { max: 100 }),
    province: oneOf((body.province || '').toUpperCase(), 'Province', PROVINCES),
    postalCode: text(body.postalCode, 'Postal code', { max: 7, pattern: POSTAL, hint: 'must look like N6A 3K7' })
      .toUpperCase().replace(/^(...)\s?(...)$/, '$1 $2'),
  };
}

// Configure delivery location: save a new address.
router.post('/:cid/addresses', route(async (req, { q }) => {
  const cid = int(req.params.cid, 'Customer ID');
  await requireCustomer(q, cid);
  const a = readAddress(req.body);
  await q(`INSERT INTO CustomerAddress (customerID, street, city, province, postalCode)
           VALUES (?, ?, ?, ?, ?)`, [cid, a.street, a.city, a.province, a.postalCode]);
  return a;
}));

// Remove a saved address. Orders keep their own copy of the address.
router.delete('/:cid/addresses', route(async (req, { q }) => {
  const cid = int(req.params.cid, 'Customer ID');
  const a = readAddress(req.body);
  const result = await q(`DELETE FROM CustomerAddress
                          WHERE customerID = ? AND street = ? AND city = ? AND province = ? AND postalCode = ?`,
  [cid, a.street, a.city, a.province, a.postalCode]);
  if (!result.affectedRows) throw notFound('That address is not saved for this customer.');
  return { removed: result.affectedRows };
}));

// ---------------------------------------------------------------- ordering
// Place an order: one Orders row and one OrderContains row per product, in a
// transaction. The estimated delivery date comes from the tier's
// deliveryDays and the price from the listing. A new address is saved too.
router.post('/:cid/orders', route(async (req, { q, tx, today }) => {
  const cid = int(req.params.cid, 'Customer ID');
  const body = req.body || {};
  const tier = text(body.tier, 'Delivery tier', { max: 50 });
  const address = readAddress(body.address || {});
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw bad('Add at least one product to the order.');
  if (items.length > 10) throw bad('An order can contain at most 10 different products.');
  const lines = items.map((it, i) => ({
    productID: int(it.productID, `Product ${i + 1}`),
    quantity: int(it.quantity, `Quantity of product ${i + 1}`, { max: 20 }),
  }));
  if (new Set(lines.map((l) => l.productID)).size !== lines.length) throw bad('Each product can only appear once.');

  await requireCustomer(q, cid);
  const ids = lines.map((l) => l.productID);

  return tx(async (t) => {
    // every product must be listed and have enough units that are not
    // already claimed by other unshipped orders
    const avail = await t(`
      SELECT p.productID, p.productName, p.listingStatus, av.available
      FROM Product p
      JOIN (${AVAILABLE_SQL}) AS av ON av.productID = p.productID
      WHERE p.productID IN (?)`, [ids]);
    for (const l of lines) {
      const a = avail.find((r) => r.productID === l.productID);
      if (!a) throw bad(`Product ${l.productID} does not exist.`);
      if (a.listingStatus !== 'Active') throw bad(`${a.productName} is no longer for sale.`);
      if (a.available < l.quantity) throw bad(`Only ${Math.max(a.available, 0)} of ${a.productName} available.`);
    }

    // Same-Day needs one warehouse in the delivery city that holds every
    // product in the cart (relational division with NOT EXISTS)
    if (tier === 'Same-Day') {
      const local = await t(`
        SELECT f.facilityID
        FROM Storage w
        JOIN Facility f ON f.facilityID = w.facilityID
        WHERE f.city = ?
          AND NOT EXISTS (SELECT 1 FROM Product p
                          WHERE p.productID IN (?)
                            AND NOT EXISTS (SELECT 1 FROM Inventory i
                                            WHERE i.facilityID = w.facilityID
                                              AND i.productID = p.productID
                                              AND i.quantityAvailable > 0))
        LIMIT 1`, [address.city, ids]);
      if (!local.length) throw bad(`Same-Day is not available: no warehouse in ${address.city} has every product.`);
    }

    // save the address if it is new
    const saved = await t(`SELECT COUNT(*) AS n FROM CustomerAddress
                           WHERE customerID = ? AND street = ? AND city = ? AND province = ? AND postalCode = ?`,
    [cid, address.street, address.city, address.province, address.postalCode]);
    if (!saved[0].n) {
      await t(`INSERT INTO CustomerAddress (customerID, street, city, province, postalCode)
               VALUES (?, ?, ?, ?, ?)`, [cid, address.street, address.city, address.province, address.postalCode]);
    }

    const [{ nextID }] = await t('SELECT COALESCE(MAX(orderID), 0) + 1 AS nextID FROM Orders FOR UPDATE');
    const inserted = await t(`
      INSERT INTO Orders (orderID, customerID, shipmentID, orderDate, street, city, province,
                          postalCode, deliveryTier, estimatedDeliveryDate, actualDeliveryDate)
      SELECT ?, ?, NULL, ?, ?, ?, ?, ?, t.deliveryTier,
             DATE_ADD(?, INTERVAL t.deliveryDays DAY), NULL
      FROM DeliveryTier t
      WHERE t.deliveryTier = ?`,
    [nextID, cid, today, address.street, address.city, address.province, address.postalCode, today, tier]);
    if (!inserted.affectedRows) throw bad(`Unknown delivery tier "${tier}".`);

    for (const l of lines) {
      await t(`INSERT INTO OrderContains (orderID, productID, quantity, unitPriceAtPurchase)
               SELECT ?, p.productID, ?, p.listingPrice
               FROM ActiveProductCatalog p
               WHERE p.productID = ?`, [nextID, l.quantity, l.productID]);
    }
    return { orderID: nextID };
  });
}));

// ---------------------------------------------------------------- history
const STATUS_SQL = `CASE
    WHEN o.shipmentID IS NULL         THEN 'Processing'
    WHEN o.actualDeliveryDate IS NULL THEN 'Shipped'
    ELSE 'Delivered' END`;

// Customer Order History, filterable by date range, status and product name.
router.get('/:cid/orders', route(async (req, { q }) => {
  const cid = int(req.params.cid, 'Customer ID');
  const from = date(req.query.from, 'From date');
  const to = date(req.query.to, 'To date');
  const status = oneOf(req.query.status, 'Status', ['Processing', 'Shipped', 'Delivered', 'Refunded'], null);
  const product = text(req.query.product, 'Product name', { optional: true, max: 100 });

  const where = ['o.customerID = ?'];
  const params = [cid];
  if (from) { where.push('o.orderDate >= ?'); params.push(from); }
  if (to) { where.push('o.orderDate <= ?'); params.push(to); }
  if (status && status !== 'Refunded') { where.push(`${STATUS_SQL} = ?`); params.push(status); }
  if (product) {
    where.push(`EXISTS (SELECT 1 FROM OrderContains x JOIN Product px ON px.productID = x.productID
                        WHERE x.orderID = o.orderID AND px.productName LIKE ?)`);
    params.push(`%${product}%`);
  }

  const orders = await q(`
    SELECT o.orderID, o.orderDate, ${STATUS_SQL} AS status, o.deliveryTier,
           o.street, o.city, o.province, o.postalCode,
           o.estimatedDeliveryDate, o.actualDeliveryDate, s.trackingNumber,
           SUM(oc.quantity * oc.unitPriceAtPurchase)                AS itemsTotal,
           t.shippingFee,
           SUM(oc.quantity * oc.unitPriceAtPurchase) + t.shippingFee AS orderTotal,
           SUM(oc.quantity)                                         AS units,
           COALESCE(MAX(rf.units), 0)                               AS refundedUnits,
           COALESCE(MAX(rf.amount), 0)                              AS refundedAmount
    FROM Orders o
    JOIN OrderContains oc ON oc.orderID = o.orderID
    JOIN DeliveryTier t   ON t.deliveryTier = o.deliveryTier
    LEFT JOIN OrderShipment s ON s.shipmentID = o.shipmentID
    LEFT JOIN (SELECT orderID, SUM(refundQuantity) AS units, SUM(refundAmount) AS amount
               FROM Refund GROUP BY orderID) AS rf ON rf.orderID = o.orderID
    WHERE ${where.join(' AND ')}
    GROUP BY o.orderID, o.orderDate, o.shipmentID, o.deliveryTier, o.street, o.city, o.province,
             o.postalCode, o.estimatedDeliveryDate, o.actualDeliveryDate, s.trackingNumber, t.shippingFee
    ${status === 'Refunded' ? 'HAVING refundedUnits = units' : ''}
    ORDER BY o.orderDate DESC, o.orderID DESC
    LIMIT 100`, params);

  if (orders.length) {
    const lines = await q(`
      SELECT oc.orderID, oc.productID, p.productName, p.category, p.brand, oc.quantity, oc.unitPriceAtPurchase,
             COALESCE(SUM(r.refundQuantity), 0) AS refunded
      FROM OrderContains oc
      JOIN Product p ON p.productID = oc.productID
      LEFT JOIN Refund r ON r.orderID = oc.orderID AND r.productID = oc.productID
      WHERE oc.orderID IN (?)
      GROUP BY oc.orderID, oc.productID, p.productName, p.category, p.brand, oc.quantity, oc.unitPriceAtPurchase
      ORDER BY p.productName`, [orders.map((o) => o.orderID)]);
    for (const o of orders) {
      o.lines = lines.filter((l) => l.orderID === o.orderID);
      o.refundState = o.refundedUnits === 0 ? null : o.refundedUnits >= o.units ? 'Refunded' : 'Partly refunded';
    }
  }
  return orders;
}));

// ---------------------------------------------------------------- refunds
// Refund a whole order, or chosen quantities of chosen products. Refunds are
// processed immediately. trg_refund_validate rejects refunds of undelivered
// orders or of more than was bought; trg_refund_restock returns the units to
// the warehouse that shipped them.
router.post('/:cid/orders/:oid/refunds', route(async (req, { q, tx, today }) => {
  const cid = int(req.params.cid, 'Customer ID');
  const oid = int(req.params.oid, 'Order ID');
  const body = req.body || {};
  const reason = text(body.reason, 'Reason', { max: 500 });
  const whole = body.wholeOrder === true;

  const owner = await q('SELECT customerID FROM Orders WHERE orderID = ?', [oid]);
  if (!owner.length || owner[0].customerID !== cid) throw notFound(`Order ${oid} is not one of this customer's orders.`);

  return tx(async (t) => {
    if (whole) {
      // INSERT ... SELECT: one row per product, for whatever is not refunded yet
      const r = await t(`
        INSERT INTO Refund (orderID, productID, refundNumber, refundDate, refundReason,
                            refundQuantity, refundAmount)
        SELECT oc.orderID, oc.productID,
               COALESCE((SELECT MAX(r.refundNumber) FROM Refund r
                         WHERE r.orderID = oc.orderID AND r.productID = oc.productID), 0) + 1,
               ?, ?,
               oc.quantity - COALESCE((SELECT SUM(r.refundQuantity) FROM Refund r
                                       WHERE r.orderID = oc.orderID AND r.productID = oc.productID), 0),
               (oc.quantity - COALESCE((SELECT SUM(r.refundQuantity) FROM Refund r
                                        WHERE r.orderID = oc.orderID AND r.productID = oc.productID), 0))
                 * oc.unitPriceAtPurchase
        FROM OrderContains oc
        WHERE oc.orderID = ?
          AND oc.quantity > COALESCE((SELECT SUM(r.refundQuantity) FROM Refund r
                                      WHERE r.orderID = oc.orderID AND r.productID = oc.productID), 0)`,
      [today, reason, oid]);
      if (!r.affectedRows) throw bad('Everything in this order has already been refunded.');
      return { refundedLines: r.affectedRows };
    }

    const items = (Array.isArray(body.items) ? body.items : [])
      .map((it, i) => ({ productID: int(it.productID, `Product ${i + 1}`), quantity: int(it.quantity, `Quantity ${i + 1}`, { max: 1000 }) }));
    if (!items.length) throw bad('Choose at least one product to refund.');
    for (const it of items) {
      const r = await t(`
        INSERT INTO Refund (orderID, productID, refundNumber, refundDate, refundReason,
                            refundQuantity, refundAmount)
        SELECT oc.orderID, oc.productID,
               COALESCE((SELECT MAX(r.refundNumber) FROM Refund r
                         WHERE r.orderID = oc.orderID AND r.productID = oc.productID), 0) + 1,
               ?, ?, ?, ? * oc.unitPriceAtPurchase
        FROM OrderContains oc
        WHERE oc.orderID = ? AND oc.productID = ?`,
      [today, reason, it.quantity, it.quantity, oid, it.productID]);
      if (!r.affectedRows) throw bad(`Product ${it.productID} is not in order ${oid}.`);
    }
    return { refundedLines: items.length };
  });
}));

// ---------------------------------------------------------------- recommendations
// Recommended items: best sellers in the categories this customer buys from
// that they have never ordered, and best sellers among customers in their
// province over the last 90 days. Only products in stock are suggested.
router.get('/:cid/recommendations', route(async (req, { q, today }) => {
  const cid = int(req.params.cid, 'Customer ID');
  await requireCustomer(q, cid);
  const fromHistory = await q(`
    SELECT p.productID, p.productName, p.category, p.brand, p.listingPrice, SUM(oc.quantity) AS unitsSold,
           MAX(av.available) AS available
    FROM ActiveProductCatalog p
    JOIN OrderContains oc ON oc.productID = p.productID
    JOIN (${AVAILABLE_SQL}) AS av ON av.productID = p.productID
    WHERE av.available > 0
      AND p.category IN (SELECT p2.category
                         FROM Orders o2
                         JOIN OrderContains oc2 ON oc2.orderID = o2.orderID
                         JOIN Product p2        ON p2.productID = oc2.productID
                         WHERE o2.customerID = ?)
      AND NOT EXISTS (SELECT 1 FROM Orders o3
                      JOIN OrderContains oc3 ON oc3.orderID = o3.orderID
                      WHERE o3.customerID = ? AND oc3.productID = p.productID)
    GROUP BY p.productID, p.productName, p.category, p.brand, p.listingPrice
    ORDER BY unitsSold DESC
    LIMIT 5`, [cid, cid]);
  const nearby = await q(`
    SELECT p.productID, p.productName, p.category, p.brand, p.listingPrice,
           COUNT(DISTINCT o.orderID) AS ordersNearby, MIN(o.province) AS province,
           MAX(av.available) AS available
    FROM Orders o
    JOIN OrderContains oc ON oc.orderID = o.orderID
    JOIN ActiveProductCatalog p ON p.productID = oc.productID
    JOIN (${AVAILABLE_SQL}) AS av ON av.productID = p.productID
    WHERE av.available > 0
      AND o.orderDate >= DATE_SUB(?, INTERVAL 90 DAY)
      AND o.province IN (SELECT a.province FROM CustomerAddress a WHERE a.customerID = ?)
      AND o.customerID <> ?
    GROUP BY p.productID, p.productName, p.category, p.brand, p.listingPrice
    ORDER BY ordersNearby DESC, p.productID
    LIMIT 5`, [today, cid, cid]);
  return { fromHistory, nearby };
}));

module.exports = router;
