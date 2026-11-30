// Seller (supplier) features: listings with order statistics, posting and
// removing listings, price changes, and restocking from factories.
const express = require('express');
const { route, bad, notFound, int, num, text, date, oneOf } = require('./common');

const router = express.Router();

// Which factories can make which category (Factory.productionType).
const PRODUCTION_TYPE = {
  Electronics: 'Electronics Assembly', Home: 'Plastics', Kitchen: 'Food-Safe Goods', Books: 'Printing',
  Toys: 'Plastics', Sports: 'Plastics', Beauty: 'Cosmetics', Clothing: 'Textiles',
};

async function requireSupplier(q, sid) {
  const rows = await q('SELECT supplierID, supplierName, contactEmail, city, province FROM Supplier WHERE supplierID = ?', [sid]);
  if (!rows.length) throw notFound(`Supplier ${sid} does not exist.`);
  return rows[0];
}

async function requireOwnProduct(q, sid, pid) {
  const rows = await q('SELECT productID, productName, category, listingStatus FROM Product WHERE productID = ? AND supplierID = ?', [pid, sid]);
  if (!rows.length) throw notFound(`Product ${pid} is not one of this supplier's listings.`);
  return rows[0];
}

// Supplier Order History: every listing with how often it was ordered, units
// sold, revenue net of refunds, units in stock and the last order date.
router.get('/:sid/listings', route(async (req, { q }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const supplier = await requireSupplier(q, sid);
  const status = oneOf(req.query.status, 'Status', ['Active', 'Inactive', 'all'], 'all');
  const listings = await q(`
    SELECT p.productID, p.listingID, p.productName, p.listingName, p.category, p.brand,
           p.listingPrice, p.listingStatus, p.listingDate,
           COALESCE(sales.timesOrdered, 0)               AS timesOrdered,
           COALESCE(sales.unitsSold, 0)                  AS unitsSold,
           COALESCE(sales.revenue, 0) - COALESCE(rf.refunded, 0) AS netRevenue,
           sales.lastOrdered,
           COALESCE(st.units, 0)                         AS unitsInStock
    FROM Product p
    LEFT JOIN (SELECT oc.productID, COUNT(*) AS timesOrdered, SUM(oc.quantity) AS unitsSold,
                      SUM(oc.quantity * oc.unitPriceAtPurchase) AS revenue, MAX(o.orderDate) AS lastOrdered
               FROM OrderContains oc JOIN Orders o ON o.orderID = oc.orderID
               GROUP BY oc.productID) AS sales ON sales.productID = p.productID
    LEFT JOIN (SELECT productID, SUM(refundAmount) AS refunded
               FROM Refund GROUP BY productID) AS rf ON rf.productID = p.productID
    LEFT JOIN (SELECT i.productID, SUM(i.quantityAvailable) AS units
               FROM Inventory i JOIN Storage w ON w.facilityID = i.facilityID
               GROUP BY i.productID) AS st ON st.productID = p.productID
    WHERE p.supplierID = ? ${status === 'all' ? '' : 'AND p.listingStatus = ?'}
    ORDER BY p.listingStatus, timesOrdered DESC, p.productID`, status === 'all' ? [sid] : [sid, status]);

  // how often their products were ordered, month by month
  const monthly = await q(`
    SELECT DATE_FORMAT(o.orderDate, '%Y-%m') AS month,
           COUNT(DISTINCT o.orderID) AS orders, SUM(oc.quantity) AS units
    FROM Orders o
    JOIN OrderContains oc ON oc.orderID = o.orderID
    JOIN Product p ON p.productID = oc.productID
    WHERE p.supplierID = ?
    GROUP BY DATE_FORMAT(o.orderDate, '%Y-%m')
    ORDER BY month`, [sid]);
  return { supplier, listings, monthly };
}));

// Post Product Listing: inserted through the ActiveProductCatalog view
// (WITH CHECK OPTION), which only accepts Active listings.
router.post('/:sid/listings', route(async (req, { q, tx, today }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const b = req.body || {};
  const productName = text(b.productName, 'Product name', { max: 255 });
  const listingName = text(b.listingName, 'Listing title', { max: 255, optional: true }) || productName;
  const category = oneOf(b.category, 'Category', Object.keys(PRODUCTION_TYPE));
  const brand = text(b.brand, 'Brand', { max: 100, optional: true });
  const price = num(b.listingPrice, 'Price', { min: 0.01, max: 100000 });
  if (Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) throw bad('Price can have at most 2 decimals.');
  await requireSupplier(q, sid);
  return tx(async (t) => {
    const dup = await t('SELECT productID FROM Product WHERE supplierID = ? AND productName = ?', [sid, productName]);
    if (dup.length) throw bad(`You already have a listing called "${productName}" (product ${dup[0].productID}).`);
    const [{ pid, lid }] = await t('SELECT MAX(productID) + 1 AS pid, MAX(listingID) + 1 AS lid FROM Product FOR UPDATE');
    await t(`INSERT INTO ActiveProductCatalog (productID, listingID, supplierID, productName, category,
                                               brand, listingName, listingPrice, listingStatus, listingDate)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
    [pid, lid, sid, productName, category, brand, listingName, price, today]);
    return { productID: pid, listingID: lid };
  });
}));

// Remove Product Listing (stop orders) or put it back up.
router.post('/:sid/listings/:pid/status', route(async (req, { q }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const pid = int(req.params.pid, 'Product ID');
  const status = oneOf(req.body && req.body.status, 'Status', ['Active', 'Inactive']);
  const product = await requireOwnProduct(q, sid, pid);
  if (product.listingStatus === status) throw bad(`${product.productName} is already ${status}.`);
  await q('UPDATE Product SET listingStatus = ? WHERE productID = ? AND supplierID = ?', [status, pid, sid]);
  return { productID: pid, listingStatus: status };
}));

// Change prices: raise or lower every Active listing of this supplier in one
// category by a percentage (one UPDATE of many rows). Orders already placed
// keep the price they paid (OrderContains.unitPriceAtPurchase).
router.post('/:sid/prices', route(async (req, { q }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const category = oneOf(req.body.category, 'Category', Object.keys(PRODUCTION_TYPE));
  const percent = num(req.body.percent, 'Percent', { min: -50, max: 100 });
  if (percent === 0) throw bad('Percent cannot be 0.');
  await requireSupplier(q, sid);
  const r = await q(`
    UPDATE Product
    SET listingPrice = ROUND(listingPrice * (1 + ? / 100), 2)
    WHERE supplierID = ? AND category = ? AND listingStatus = 'Active'`, [percent, sid, category]);
  if (!r.affectedRows) throw bad(`You have no Active ${category} listings.`);
  return { changed: r.affectedRows };
}));

// Factories that can make a product: those that already made it, then any
// factory whose production type matches its category.
router.get('/:sid/products/:pid/factories', route(async (req, { q }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const pid = int(req.params.pid, 'Product ID');
  const product = await requireOwnProduct(q, sid, pid);
  return q(`
    SELECT f.facilityID, f.facilityName, f.city, f.country, fa.productionLeadTime,
           (SELECT COUNT(*) FROM SourcingPurchase sp
            WHERE sp.factoryID = fa.facilityID AND sp.productID = ?) AS pastPurchases,
           COALESCE((SELECT i.quantityAvailable FROM Inventory i
                     WHERE i.facilityID = fa.facilityID AND i.productID = ?), 0) AS unitsAtFactory
    FROM Factory fa
    JOIN Facility f ON f.facilityID = fa.facilityID
    WHERE fa.productionType = ?
       OR EXISTS (SELECT 1 FROM SourcingPurchase sp WHERE sp.factoryID = fa.facilityID AND sp.productID = ?)
    ORDER BY pastPurchases DESC, f.country, f.city`, [pid, pid, PRODUCTION_TYPE[product.category], pid]);
}));

// Supplier Restocking: buy units from a factory (SourcingPurchase; the trigger
// adds them to the factory's stock) and ship them to a warehouse
// (InventoryShipment; the trigger takes them out of the factory). The
// shipment is in transit until Operations receives it.
router.post('/:sid/restocks', route(async (req, { q, tx, today }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const b = req.body || {};
  const pid = int(b.productID, 'Product');
  const factoryID = int(b.factoryID, 'Factory');
  const warehouseID = int(b.warehouseID, 'Warehouse');
  const quantity = int(b.quantity, 'Quantity', { max: 100000 });
  const ship = int(b.shipQuantity, 'Units to ship now', { min: 0, max: quantity });
  const carrierID = int(b.carrierID, 'Carrier');
  const product = await requireOwnProduct(q, sid, pid);
  if (product.listingStatus !== 'Active') throw bad('Only Active listings can be restocked.');

  return tx(async (t) => {
    const fac = await t('SELECT facilityID FROM Factory WHERE facilityID = ?', [factoryID]);
    if (!fac.length) throw bad('That factory does not exist.');
    const wh = await t('SELECT facilityID FROM Storage WHERE facilityID = ?', [warehouseID]);
    if (!wh.length) throw bad('That warehouse does not exist.');
    const [{ purchaseID }] = await t('SELECT COALESCE(MAX(purchaseID), 0) + 1 AS purchaseID FROM SourcingPurchase FOR UPDATE');
    await t(`
      INSERT INTO SourcingPurchase (purchaseID, productID, factoryID, purchaseDate, quantityPurchased, unitCost)
      SELECT ?, p.productID, ?, ?, ?, ROUND(p.listingPrice * 0.4, 2)
      FROM Product p WHERE p.productID = ?`, [purchaseID, factoryID, today, quantity, pid]);
    let shipmentID = null;
    if (ship > 0) {
      [{ shipmentID }] = await t('SELECT COALESCE(MAX(shipmentID), 0) + 1 AS shipmentID FROM InventoryShipment FOR UPDATE');
      await t(`INSERT INTO InventoryShipment (shipmentID, timeSent, timeArrived, originFacilityID,
                                              destinationFacilityID, carrierID)
               VALUES (?, CONCAT(?, ' 12:00:00'), NULL, ?, ?, ?)`, [shipmentID, today, factoryID, warehouseID, carrierID]);
      await t('INSERT INTO InventoryShipmentContains (shipmentID, productID, quantity) VALUES (?, ?, ?)',
        [shipmentID, pid, ship]);
    }
    const stock = await t(`SELECT i.facilityID, f.facilityName, i.quantityAvailable
                           FROM Inventory i JOIN Facility f ON f.facilityID = i.facilityID
                           WHERE i.productID = ? AND i.facilityID = ?`, [pid, factoryID]);
    return { purchaseID, shipmentID, factoryStock: stock[0] || null };
  });
}));

// Restock history: purchases from factories and the deliveries that carried
// this supplier's products to warehouses, filterable by product and dates.
router.get('/:sid/restocks', route(async (req, { q }) => {
  const sid = int(req.params.sid, 'Supplier ID');
  const pid = int(req.query.product, 'Product', { optional: true });
  const from = date(req.query.from, 'From date');
  const to = date(req.query.to, 'To date');
  const cond = (col) => {
    const w = ['p.supplierID = ?'];
    const params = [sid];
    if (pid) { w.push('p.productID = ?'); params.push(pid); }
    if (from) { w.push(`${col} >= ?`); params.push(from); }
    if (to) { w.push(`${col} <= ?`); params.push(`${to} 23:59:59`); }
    return [w.join(' AND '), params];
  };
  const [w1, p1] = cond('sp.purchaseDate');
  const purchases = await q(`
    SELECT sp.purchaseID, sp.purchaseDate, p.productID, p.productName,
           f.facilityName AS factory, f.country, sp.quantityPurchased, sp.unitCost,
           sp.quantityPurchased * sp.unitCost AS totalCost
    FROM SourcingPurchase sp
    JOIN Product p  ON p.productID  = sp.productID
    JOIN Facility f ON f.facilityID = sp.factoryID
    WHERE ${w1}
    ORDER BY sp.purchaseDate DESC, sp.purchaseID DESC
    LIMIT 100`, p1);
  const [w2, p2] = cond('s.timeSent');
  const deliveries = await q(`
    SELECT s.shipmentID, s.timeSent, s.timeArrived, p.productID, p.productName, c.quantity,
           fo.facilityName AS fromFacility, fo.country AS fromCountry,
           fd.facilityName AS toWarehouse, cr.carrierName
    FROM InventoryShipment s
    JOIN InventoryShipmentContains c ON c.shipmentID = s.shipmentID
    JOIN Product p   ON p.productID   = c.productID
    JOIN Factory fa  ON fa.facilityID = s.originFacilityID
    JOIN Facility fo ON fo.facilityID = s.originFacilityID
    JOIN Facility fd ON fd.facilityID = s.destinationFacilityID
    JOIN Carrier cr  ON cr.carrierID  = s.carrierID
    WHERE ${w2}
    ORDER BY s.timeSent DESC, s.shipmentID DESC
    LIMIT 100`, p2);
  return { purchases, deliveries };
}));

module.exports = router;
