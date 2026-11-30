// Map: the supply network (factories, warehouses and the flows of stock
// between them) and the journey of one order through it.
const express = require('express');
const { route, notFound, int } = require('./common');

const router = express.Router();

// Every facility with its stock, and every origin -> destination pair of
// inventory shipments with how much moved along it.
router.get('/network', route(async (req, { q }) => {
  const facilities = await q(`
    SELECT f.facilityID, f.facilityName, f.city, f.province, f.country,
           CASE WHEN fa.facilityID IS NOT NULL THEN 'Factory' ELSE 'Warehouse' END AS kind,
           COALESCE(SUM(i.quantityAvailable), 0) AS unitsInStock,
           COUNT(i.productID) AS products
    FROM Facility f
    LEFT JOIN Factory fa  ON fa.facilityID = f.facilityID
    LEFT JOIN Inventory i ON i.facilityID = f.facilityID
    GROUP BY f.facilityID, f.facilityName, f.city, f.province, f.country, fa.facilityID
    ORDER BY f.facilityID`);
  const flows = await q(`
    SELECT s.originFacilityID AS origin, s.destinationFacilityID AS destination,
           COUNT(*) AS shipments, SUM(u.units) AS units,
           SUM(CASE WHEN s.timeArrived IS NULL THEN 1 ELSE 0 END) AS inTransit
    FROM InventoryShipment s
    JOIN (SELECT shipmentID, SUM(quantity) AS units
          FROM InventoryShipmentContains GROUP BY shipmentID) AS u ON u.shipmentID = s.shipmentID
    GROUP BY s.originFacilityID, s.destinationFacilityID`);
  return { facilities, flows };
}));

// The journey of one order: for each product, follow the stock backwards from
// the warehouse that shipped it - the delivery that brought it there, the one
// before that (warehouse transfers), up to the factory and the purchase.
// Dates are compared by day: stock that arrived on the day the order left counts.
router.get('/order/:oid', route(async (req, { q, today }) => {
  const oid = int(req.params.oid, 'Order ID');
  const rows = await q(`
    SELECT o.orderID, o.customerID, o.orderDate, o.deliveryTier, o.street, o.city, o.province,
           o.estimatedDeliveryDate, o.actualDeliveryDate,
           CASE WHEN o.shipmentID IS NULL THEN 'Processing'
                WHEN o.actualDeliveryDate IS NULL THEN 'Shipped' ELSE 'Delivered' END AS status,
           s.shipmentID, s.trackingNumber, s.timeSent, s.storageID,
           f.facilityName AS warehouse, f.city AS warehouseCity, f.province AS warehouseProvince,
           c.carrierName
    FROM Orders o
    LEFT JOIN OrderShipment s ON s.shipmentID = o.shipmentID
    LEFT JOIN Facility f      ON f.facilityID = s.storageID
    LEFT JOIN Carrier c       ON c.carrierID = s.carrierID
    WHERE o.orderID = ?`, [oid]);
  if (!rows.length) throw notFound(`Order ${oid} does not exist.`);
  const order = rows[0];
  const lines = await q(`SELECT oc.productID, p.productName, p.category, p.brand, oc.quantity
                         FROM OrderContains oc JOIN Product p ON p.productID = oc.productID
                         WHERE oc.orderID = ? ORDER BY p.productName`, [oid]);

  const facilityIds = new Set(order.storageID ? [order.storageID] : []);
  for (const line of lines) {
    line.legs = [];
    if (!order.storageID) continue;          // not assembled yet: no warehouse to trace from
    let at = order.storageID;
    let before = order.timeSent;
    for (let hop = 0; hop < 5; hop++) {
      const inbound = await q(`
        SELECT s.shipmentID, s.timeSent, s.timeArrived, s.originFacilityID, s.destinationFacilityID,
               c.quantity, cr.carrierName,
               CASE WHEN fa.facilityID IS NULL THEN 'Warehouse' ELSE 'Factory' END AS originKind
        FROM InventoryShipment s
        JOIN InventoryShipmentContains c ON c.shipmentID = s.shipmentID
        JOIN Carrier cr ON cr.carrierID = s.carrierID
        LEFT JOIN Factory fa ON fa.facilityID = s.originFacilityID
        WHERE c.productID = ? AND s.destinationFacilityID = ?
          AND s.timeArrived IS NOT NULL AND DATE(s.timeArrived) <= DATE(?)
        ORDER BY s.timeArrived DESC
        LIMIT 1`, [line.productID, at, before]);
      if (!inbound.length) break;
      const leg = inbound[0];
      facilityIds.add(leg.originFacilityID);
      facilityIds.add(leg.destinationFacilityID);
      line.legs.unshift(leg);
      if (leg.originKind === 'Factory') {
        const purchase = await q(`
          SELECT purchaseID, purchaseDate, quantityPurchased
          FROM SourcingPurchase
          WHERE productID = ? AND factoryID = ? AND purchaseDate <= DATE(?)
          ORDER BY purchaseDate DESC, purchaseID DESC
          LIMIT 1`, [line.productID, leg.originFacilityID, leg.timeSent]);
        line.purchase = purchase[0] || null;
        break;
      }
      at = leg.originFacilityID;
      before = leg.timeSent;
    }
  }
  const facilities = facilityIds.size
    ? await q(`SELECT f.facilityID, f.facilityName, f.city, f.province, f.country,
                      CASE WHEN fa.facilityID IS NULL THEN 'Warehouse' ELSE 'Factory' END AS kind
               FROM Facility f LEFT JOIN Factory fa ON fa.facilityID = f.facilityID
               WHERE f.facilityID IN (?)`, [[...facilityIds]])
    : [];
  return { today, order, lines, facilities };
}));

module.exports = router;
