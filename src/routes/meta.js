// Lookups used by every page: people pickers, dropdown lists, package
// tracking (open to anyone with an order ID or tracking number) and reset.
const express = require('express');
const { route, bad, text } = require('./common');
const { resetDatabase } = require('../db/reset');
const clock = require('../clock');

const router = express.Router();

// Customer picker: search by ID or name; most active customers first.
router.get('/customers', route(async (req, { q }) => {
  const term = (req.query.q || '').trim();
  const where = term ? 'WHERE c.customerID = ? OR CONCAT(c.firstName, \' \', c.lastName) LIKE ?' : '';
  const params = term ? [Number(term) || 0, `%${term}%`] : [];
  return q(`
    SELECT c.customerID, c.firstName, c.lastName, c.email, COUNT(o.orderID) AS orders
    FROM Customer c
    LEFT JOIN Orders o ON o.customerID = c.customerID
    ${where}
    GROUP BY c.customerID, c.firstName, c.lastName, c.email
    ORDER BY orders DESC, c.customerID
    LIMIT 40`, params);
}));

// Supplier picker: search by ID or name; suppliers with the most listings first.
router.get('/suppliers', route(async (req, { q }) => {
  const term = (req.query.q || '').trim();
  const where = term ? 'WHERE s.supplierID = ? OR s.supplierName LIKE ?' : '';
  const params = term ? [Number(term) || 0, `%${term}%`] : [];
  return q(`
    SELECT s.supplierID, s.supplierName, s.city, COUNT(p.productID) AS listings
    FROM Supplier s
    LEFT JOIN Product p ON p.supplierID = s.supplierID
    ${where}
    GROUP BY s.supplierID, s.supplierName, s.city
    ORDER BY listings DESC, s.supplierID
    LIMIT 40`, params);
}));

// Values for dropdowns.
router.get('/lookups', route(async (req, { q, today }) => {
  const [categories, tiers, carriers, warehouses, factories, provinces] = [
    await q('SELECT DISTINCT category FROM Product ORDER BY category'),
    await q('SELECT deliveryTier, shippingFee, deliveryDays FROM DeliveryTier ORDER BY deliveryDays DESC'),
    await q('SELECT carrierID, carrierName, carrierType FROM Carrier ORDER BY carrierName'),
    await q(`SELECT f.facilityID, f.facilityName, f.city, f.province
             FROM Storage s JOIN Facility f ON f.facilityID = s.facilityID
             ORDER BY f.city, f.facilityID`),
    await q(`SELECT f.facilityID, f.facilityName, f.city, f.country, fa.productionType, fa.productionLeadTime
             FROM Factory fa JOIN Facility f ON f.facilityID = fa.facilityID
             ORDER BY f.country, f.city`),
    await q('SELECT DISTINCT province FROM Orders ORDER BY province'),
  ];
  return {
    today,
    categories: categories.map((r) => r.category),
    tiers, carriers, warehouses, factories,
    provinces: provinces.map((r) => r.province),
  };
}));

// Track a package by order ID or tracking number. A tracking number belongs to
// a shipment, so it can match several orders that travelled together.
router.get('/track', route(async (req, { q }) => {
  const term = text(req.query.q, 'Order ID or tracking number', { max: 30 });
  const isId = /^\d+$/.test(term);
  const orders = await q(`
    SELECT o.orderID,
           s.trackingNumber,
           CASE
             WHEN o.shipmentID IS NULL         THEN 'Processing'
             WHEN o.actualDeliveryDate IS NULL THEN 'Shipped'
             ELSE 'Delivered'
           END AS status,
           o.orderDate, o.deliveryTier, o.city, o.province,
           o.estimatedDeliveryDate, o.actualDeliveryDate,
           s.timeSent,
           f.facilityName AS shippedFrom, f.city AS shippedFromCity,
           c.carrierName, c.trackingWebsite, c.contactPhoneNumber AS carrierPhone
    FROM Orders o
    LEFT JOIN OrderShipment s ON s.shipmentID = o.shipmentID
    LEFT JOIN Carrier c       ON c.carrierID  = s.carrierID
    LEFT JOIN Facility f      ON f.facilityID = s.storageID
    WHERE ${isId ? 'o.orderID = ?' : 's.trackingNumber = ?'}
    ORDER BY o.orderID`, [isId ? Number(term) : term]);
  if (!orders.length) throw bad(`No package found for "${term}".`);
  return orders;
}));

// Rebuild the database from the dump (undo everything done in a demo).
router.post('/reset', route(async () => {
  const statements = await resetDatabase();
  clock.reset();                    // back to the snapshot date
  return { statements, today: clock.today() };
}));

module.exports = router;
