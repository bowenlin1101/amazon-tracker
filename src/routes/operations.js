// Operations (staff and managers): sales reports, delivery performance,
// at-risk packages, fulfilling orders, receiving stock and inventory.
const express = require('express');
const { route, bad, notFound, int, text, date } = require('./common');

const router = express.Router();

// Revenue of each order, net of refunds (items + shipping - refunds).
const ORDER_TOTALS = `
  SELECT o.orderID, o.orderDate, o.province, o.shipmentID,
         SUM(oc.quantity * oc.unitPriceAtPurchase) + dt.shippingFee
           - COALESCE((SELECT SUM(r.refundAmount) FROM Refund r WHERE r.orderID = o.orderID), 0) AS netTotal
  FROM Orders o
  JOIN OrderContains oc ON oc.orderID = o.orderID
  JOIN DeliveryTier dt  ON dt.deliveryTier = o.deliveryTier
  WHERE o.orderDate BETWEEN ? AND ? AND (? IS NULL OR o.province = ?)
  GROUP BY o.orderID, o.orderDate, o.province, o.shipmentID, dt.shippingFee`;

// Sales and Performance Reports, filtered by date range and province.
router.get('/reports', route(async (req, { q }) => {
  const from = date(req.query.from, 'From date') || '2025-01-01';
  const to = date(req.query.to, 'To date') || '2026-11-19';
  const province = text(req.query.province, 'Province', { optional: true, max: 10 });
  if (from > to) throw bad('From date is after To date.');
  const f = [from, to, province, province];

  const monthly = await q(`
    SELECT DATE_FORMAT(t.orderDate, '%Y-%m') AS month, COUNT(*) AS orders,
           ROUND(SUM(t.netTotal), 2) AS revenue, ROUND(AVG(t.netTotal), 2) AS avgOrderValue
    FROM (${ORDER_TOTALS}) AS t
    GROUP BY DATE_FORMAT(t.orderDate, '%Y-%m')
    ORDER BY month`, f);

  const byProvince = await q(`
    SELECT t.province, COUNT(*) AS orders, ROUND(SUM(t.netTotal), 2) AS revenue,
           ROUND(AVG(t.netTotal), 2) AS avgOrderValue
    FROM (${ORDER_TOTALS}) AS t
    GROUP BY t.province
    ORDER BY revenue DESC`, f);

  // the best-selling product of each category: a product whose units are
  // >= ALL other products' units in the same category
  const bestSellers = await q(`
    WITH sales AS (
      SELECT p.category, p.productID, p.productName, SUM(oc.quantity) AS units,
             SUM(oc.quantity * oc.unitPriceAtPurchase) AS revenue
      FROM OrderContains oc
      JOIN Orders o  ON o.orderID = oc.orderID
      JOIN Product p ON p.productID = oc.productID
      WHERE o.orderDate BETWEEN ? AND ? AND (? IS NULL OR o.province = ?)
      GROUP BY p.category, p.productID, p.productName)
    SELECT s.category, s.productID, s.productName, s.units, ROUND(s.revenue, 2) AS revenue
    FROM sales s
    WHERE s.units >= ALL (SELECT s2.units FROM sales s2 WHERE s2.category = s.category)
    ORDER BY s.category`, f);

  const bySupplier = await q(`
    SELECT s.supplierID, s.supplierName, COUNT(DISTINCT o.orderID) AS orders,
           SUM(oc.quantity) AS units, ROUND(SUM(oc.quantity * oc.unitPriceAtPurchase), 2) AS revenue
    FROM OrderContains oc
    JOIN Orders o   ON o.orderID = oc.orderID
    JOIN Product p  ON p.productID = oc.productID
    JOIN Supplier s ON s.supplierID = p.supplierID
    WHERE o.orderDate BETWEEN ? AND ? AND (? IS NULL OR o.province = ?)
    GROUP BY s.supplierID, s.supplierName
    ORDER BY revenue DESC
    LIMIT 10`, f);

  const busiestWarehouses = await q(`
    SELECT f.facilityID, f.facilityName, f.city, COUNT(*) AS ordersFulfilled,
           ROUND(AVG(DATEDIFF(DATE(os.timeSent), o.orderDate)), 2) AS avgDaysToShip
    FROM Orders o
    JOIN OrderShipment os ON os.shipmentID = o.shipmentID
    JOIN Facility f       ON f.facilityID = os.storageID
    WHERE o.orderDate BETWEEN ? AND ? AND (? IS NULL OR o.province = ?)
    GROUP BY f.facilityID, f.facilityName, f.city
    ORDER BY ordersFulfilled DESC
    LIMIT 10`, f);

  return { from, to, province, monthly, byProvince, bestSellers, bySupplier, busiestWarehouses };
}));

// Delivery Tier report and Late Delivery Detection by carrier and warehouse.
router.get('/delivery', route(async (req, { q }) => {
  const tiers = await q(`
    SELECT t.deliveryTier, t.shippingFee, t.deliveryDays AS promisedDays,
           COUNT(o.orderID) AS delivered,
           ROUND(AVG(DATEDIFF(o.actualDeliveryDate, o.orderDate)), 2) AS avgDaysToDeliver,
           ROUND(100 * SUM(CASE WHEN o.actualDeliveryDate <= o.estimatedDeliveryDate THEN 1 ELSE 0 END)
                 / COUNT(o.orderID), 1) AS pctOnTime
    FROM DeliveryTier t
    JOIN Orders o ON o.deliveryTier = t.deliveryTier
    WHERE o.actualDeliveryDate IS NOT NULL
    GROUP BY t.deliveryTier, t.shippingFee, t.deliveryDays
    ORDER BY t.deliveryDays DESC`);
  const lateSql = (groupCols, joins) => `
    SELECT ${groupCols}, COUNT(*) AS delivered,
           SUM(CASE WHEN o.actualDeliveryDate > o.estimatedDeliveryDate THEN 1 ELSE 0 END) AS late,
           ROUND(100 * SUM(CASE WHEN o.actualDeliveryDate > o.estimatedDeliveryDate THEN 1 ELSE 0 END)
                 / COUNT(*), 1) AS pctLate,
           CASE WHEN SUM(CASE WHEN o.actualDeliveryDate > o.estimatedDeliveryDate THEN 1 ELSE 0 END) / COUNT(*)
                     > (SELECT SUM(CASE WHEN actualDeliveryDate > estimatedDeliveryDate THEN 1 ELSE 0 END) / COUNT(*)
                        FROM Orders WHERE actualDeliveryDate IS NOT NULL)
                THEN 1 ELSE 0 END AS aboveAverage
    FROM Orders o
    JOIN OrderShipment os ON os.shipmentID = o.shipmentID
    ${joins}
    WHERE o.actualDeliveryDate IS NOT NULL
    GROUP BY ${groupCols}
    ORDER BY pctLate DESC`;
  const carriers = await q(lateSql('c.carrierID, c.carrierName', 'JOIN Carrier c ON c.carrierID = os.carrierID'));
  const warehouses = await q(lateSql('f.facilityID, f.facilityName', 'JOIN Facility f ON f.facilityID = os.storageID'));
  const [overall] = await q(`
    SELECT ROUND(100 * SUM(CASE WHEN actualDeliveryDate > estimatedDeliveryDate THEN 1 ELSE 0 END) / COUNT(*), 1) AS pctLate
    FROM Orders WHERE actualDeliveryDate IS NOT NULL`);
  return { tiers, carriers, warehouses: warehouses.slice(0, 12), overallPctLate: overall.pctLate };
}));

// At-risk packages: not delivered and due within `days` days of today, or
// already overdue (read from OrderStatusView).
router.get('/at-risk', route(async (req, { q, today }) => {
  const days = int(req.query.days, 'Days', { min: -30, max: 30, optional: true }) ?? 0;
  return q(`
    SELECT v.orderID, v.orderDate, v.deliveryTier, v.status, v.trackingNumber, v.carrierName,
           f.facilityName AS warehouse, v.city, v.province, v.estimatedDeliveryDate,
           DATEDIFF(?, v.estimatedDeliveryDate) AS daysOverdue
    FROM OrderStatusView v
    LEFT JOIN Facility f ON f.facilityID = v.shippedFromWarehouse
    WHERE v.status <> 'Delivered'
      AND v.estimatedDeliveryDate <= DATE_ADD(?, INTERVAL ? DAY)
    ORDER BY v.estimatedDeliveryDate, v.orderID
    LIMIT 200`, [today, today, days]);
}));

// ---------------------------------------------------------------- fulfilment
// Orders waiting to be assembled and shipped.
router.get('/processing', route(async (req, { q, today }) => q(`
  SELECT o.orderID, o.orderDate, DATEDIFF(?, o.orderDate) AS daysWaiting, o.deliveryTier,
         o.city, o.province, o.estimatedDeliveryDate,
         COUNT(*) AS products, SUM(oc.quantity) AS units,
         GROUP_CONCAT(CONCAT(oc.quantity, ' x ', p.productName) ORDER BY p.productName SEPARATOR ', ') AS items
  FROM Orders o
  JOIN OrderContains oc ON oc.orderID = o.orderID
  JOIN Product p        ON p.productID = oc.productID
  WHERE o.shipmentID IS NULL
  GROUP BY o.orderID, o.orderDate, o.deliveryTier, o.city, o.province, o.estimatedDeliveryDate
  ORDER BY o.estimatedDeliveryDate, o.orderID
  LIMIT 300`, [today])));

// Warehouses that can ship an order: those that hold enough of EVERY product
// in it (relational division with a double NOT EXISTS), closest first.
router.get('/orders/:oid/warehouses', route(async (req, { q }) => {
  const oid = int(req.params.oid, 'Order ID');
  const order = await q('SELECT orderID, city, province, shipmentID FROM Orders WHERE orderID = ?', [oid]);
  if (!order.length) throw notFound(`Order ${oid} does not exist.`);
  const lines = await q(`
    SELECT oc.productID, p.productName, p.category, p.brand, oc.quantity,
           (SELECT SUM(i.quantityAvailable) FROM Inventory i JOIN Storage w ON w.facilityID = i.facilityID
            WHERE i.productID = oc.productID) AS unitsInAllWarehouses
    FROM OrderContains oc JOIN Product p ON p.productID = oc.productID
    WHERE oc.orderID = ?`, [oid]);
  const warehouses = await q(`
    SELECT f.facilityID, f.facilityName, f.city, f.province,
           CASE WHEN f.city = o.city THEN 'Same city'
                WHEN f.province = o.province THEN 'Same province'
                ELSE 'Other province' END AS distance
    FROM Storage w
    JOIN Facility f ON f.facilityID = w.facilityID
    JOIN Orders o   ON o.orderID = ?
    WHERE NOT EXISTS (SELECT 1 FROM OrderContains oc
                      WHERE oc.orderID = o.orderID
                        AND NOT EXISTS (SELECT 1 FROM Inventory i
                                        WHERE i.facilityID = w.facilityID
                                          AND i.productID = oc.productID
                                          AND i.quantityAvailable >= oc.quantity))
    ORDER BY CASE WHEN f.city = o.city THEN 0 WHEN f.province = o.province THEN 1 ELSE 2 END, f.facilityID`, [oid]);
  return { order: order[0], lines, warehouses };
}));

// Ship an order: create the shipment, then give the order its shipmentID.
// trg_order_ship checks the warehouse has everything and takes the stock.
router.post('/orders/:oid/ship', route(async (req, { tx, today }) => {
  const oid = int(req.params.oid, 'Order ID');
  const warehouseID = int(req.body.warehouseID, 'Warehouse');
  const carrierID = int(req.body.carrierID, 'Carrier');
  return tx(async (t) => {
    const o = await t('SELECT orderID, shipmentID FROM Orders WHERE orderID = ? FOR UPDATE', [oid]);
    if (!o.length) throw notFound(`Order ${oid} does not exist.`);
    if (o[0].shipmentID) throw bad(`Order ${oid} has already shipped.`);
    const [{ sid }] = await t('SELECT COALESCE(MAX(shipmentID), 0) + 1 AS sid FROM OrderShipment FOR UPDATE');
    const tracking = `GT${String(sid).padStart(6, '0')}${String(oid).padStart(6, '0')}`;
    await t(`INSERT INTO OrderShipment (shipmentID, trackingNumber, timeSent, storageID, carrierID)
             VALUES (?, ?, CONCAT(?, ' ', CURTIME()), ?, ?)`, [sid, tracking, today, warehouseID, carrierID]);
    await t('UPDATE Orders SET shipmentID = ? WHERE orderID = ?', [sid, oid]);
    return { orderID: oid, shipmentID: sid, trackingNumber: tracking };
  });
}));

// Record a delivery (the carrier confirms the package arrived today).
router.post('/orders/:oid/deliver', route(async (req, { q, today }) => {
  const oid = int(req.params.oid, 'Order ID');
  const r = await q(`UPDATE Orders SET actualDeliveryDate = ?
                     WHERE orderID = ? AND shipmentID IS NOT NULL AND actualDeliveryDate IS NULL`, [today, oid]);
  if (!r.affectedRows) throw bad(`Order ${oid} is not out for delivery (it is still processing or already delivered).`);
  return { orderID: oid, actualDeliveryDate: today };
}));

// Orders on the way to customers, for recording deliveries.
router.get('/shipped', route(async (req, { q, today }) => q(`
  SELECT v.orderID, v.trackingNumber, v.carrierName, v.city, v.deliveryTier,
         v.estimatedDeliveryDate, DATEDIFF(?, v.estimatedDeliveryDate) AS daysOverdue
  FROM OrderStatusView v
  WHERE v.status = 'Shipped'
  ORDER BY v.estimatedDeliveryDate, v.orderID
  LIMIT 300`, [today])));

// ---------------------------------------------------------------- stock
// Inventory shipments still in transit.
router.get('/inbound', route(async (req, { q }) => q(`
  SELECT s.shipmentID, s.timeSent, fo.facilityName AS fromFacility, fo.country AS fromCountry,
         fd.facilityName AS toWarehouse, c.carrierName,
         COUNT(*) AS products, SUM(isc.quantity) AS units,
         GROUP_CONCAT(CONCAT(isc.quantity, ' x ', p.productName) ORDER BY p.productName SEPARATOR ', ') AS items
  FROM InventoryShipment s
  JOIN InventoryShipmentContains isc ON isc.shipmentID = s.shipmentID
  JOIN Product p   ON p.productID = isc.productID
  JOIN Facility fo ON fo.facilityID = s.originFacilityID
  JOIN Facility fd ON fd.facilityID = s.destinationFacilityID
  JOIN Carrier c   ON c.carrierID = s.carrierID
  WHERE s.timeArrived IS NULL
  GROUP BY s.shipmentID, s.timeSent, fo.facilityName, fo.country, fd.facilityName, c.carrierName
  ORDER BY s.timeSent, s.shipmentID`)));

// Receive shipments: setting timeArrived fires trg_inventory_shipment_arrive,
// which adds everything on them to the destination warehouse.
router.post('/inbound/receive', route(async (req, { q, today }) => {
  const ids = (Array.isArray(req.body.shipmentIDs) ? req.body.shipmentIDs : []).map((v) => int(v, 'Shipment ID'));
  if (!ids.length) throw bad('Choose at least one shipment to receive.');
  const r = await q(`UPDATE InventoryShipment SET timeArrived = GREATEST(timeSent, CONCAT(?, ' 17:00:00'))
                     WHERE shipmentID IN (?) AND timeArrived IS NULL`, [today, ids]);
  if (!r.affectedRows) throw bad('Those shipments have already arrived.');
  return { received: r.affectedRows };
}));

// Warehouse Inventory Management: a warehouse's stock, with each product's
// units claimed by unshipped orders across the company and units on the way.
router.get('/inventory/:wid', route(async (req, { q }) => {
  const wid = int(req.params.wid, 'Warehouse');
  const term = text(req.query.q, 'Search', { optional: true, max: 100 });
  const lowOnly = req.query.low === '1';
  const params = [wid, wid];
  let extra = '';
  if (term) { extra += ' AND (p.productName LIKE ? OR p.productID = ?)'; params.push(`%${term}%`, Number(term) || 0); }
  if (lowOnly) extra += ' AND i.quantityAvailable < 5';
  const rows = await q(`
    SELECT p.productID, p.productName, p.category, p.brand, p.listingStatus, i.quantityAvailable,
           COALESCE(inb.units, 0) AS unitsOnTheWay
    FROM Inventory i
    JOIN Product p ON p.productID = i.productID
    LEFT JOIN (SELECT isc.productID, SUM(isc.quantity) AS units
               FROM InventoryShipment s
               JOIN InventoryShipmentContains isc ON isc.shipmentID = s.shipmentID
               WHERE s.timeArrived IS NULL AND s.destinationFacilityID = ?
               GROUP BY isc.productID) AS inb ON inb.productID = i.productID
    WHERE i.facilityID = ? ${extra}
    ORDER BY i.quantityAvailable, p.productName
    LIMIT 200`, params);
  const [summary] = await q(`
    SELECT COUNT(*) AS products, COALESCE(SUM(quantityAvailable), 0) AS units,
           SUM(CASE WHEN quantityAvailable = 0 THEN 1 ELSE 0 END) AS emptySlots,
           SUM(CASE WHEN quantityAvailable BETWEEN 1 AND 4 THEN 1 ELSE 0 END) AS lowStock
    FROM Inventory WHERE facilityID = ?`, [wid]);
  return { summary, rows };
}));

// Clear empty shelf slots: delete this warehouse's rows with no stock and no
// delivery on the way (a subset of its rows).
router.post('/inventory/:wid/cleanup', route(async (req, { q }) => {
  const wid = int(req.params.wid, 'Warehouse');
  const r = await q(`
    DELETE FROM Inventory
    WHERE facilityID = ? AND quantityAvailable = 0
      AND facilityID IN (SELECT facilityID FROM Storage)
      AND NOT EXISTS (SELECT 1 FROM InventoryShipment s
                      JOIN InventoryShipmentContains c ON c.shipmentID = s.shipmentID
                      WHERE s.destinationFacilityID = Inventory.facilityID
                        AND c.productID = Inventory.productID
                        AND s.timeArrived IS NULL)`, [wid]);
  return { deleted: r.affectedRows };
}));

module.exports = router;
