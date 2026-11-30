// Day simulation: moves "today" forward one day and does that day's work,
// all in one transaction. The triggers in the database move the stock.
//
//   1. Stock arrives: in-transit inventory shipments whose travel time is
//      over are marked arrived (trg_inventory_shipment_arrive adds the units).
//   2. Orders ship: waiting orders, most urgent first, are assembled at the
//      closest warehouse that holds every product, up to each warehouse's
//      daily capacity (Storage.orderProcessingCapacity). Orders leaving the
//      same warehouse share a shipment (trg_order_ship takes the stock).
//   3. Packages arrive: shipped orders whose travel time is over get today
//      as their delivery date.
//   4. Restocking: products that block waiting orders are bought from a
//      factory and sent to a warehouse (trg_sourcing_add_stock and
//      trg_inventory_shipment_load).
//
// Travel times are fixed so the demo behaves the same every time:
//   inventory: truck 3 days, air 5, sea 30
//   parcels:   same city 0 days, same province 1, further 3
const express = require('express');
const { route } = require('./common');
const clock = require('../clock');

const router = express.Router();

const SAME_DAY_CARRIERS = [7, 6];             // Amazon Logistics, Intelcom
const PARCEL_CARRIERS = [3, 4, 2, 1, 5, 8];   // UPS, FedEx, Purolator, Canada Post, DHL, Canpar
const AIR_FREIGHT = 12;                       // Cargojet: restocks from overseas factories
const TRUCK_FREIGHT = 9;                      // TForce Freight: restocks from North American factories
const OVERSEAS = ['China', 'Vietnam', 'Bangladesh', 'India', 'Taiwan'];
const ORDERS_PER_SHIPMENT = 5;
const MAX_RESTOCKS = 60;
const PRODUCTION_TYPE = {
  Electronics: 'Electronics Assembly', Home: 'Plastics', Kitchen: 'Food-Safe Goods', Books: 'Printing',
  Toys: 'Plastics', Sports: 'Plastics', Beauty: 'Cosmetics', Clothing: 'Textiles',
};

router.post('/next-day', route(async (req, ctx) => {
  const day = clock.addDays(clock.today(), 1);
  ctx.logLimit = 30;          // hundreds of statements run; the page shows the first 30

  const result = await ctx.tx(async (t) => {
    // ---- 1. stock arrives ---------------------------------------------
    const arrived = await t(`
      UPDATE InventoryShipment s
      JOIN Carrier c ON c.carrierID = s.carrierID
      SET s.timeArrived = GREATEST(s.timeSent, TIMESTAMP(?, '09:00:00'))
      WHERE s.timeArrived IS NULL
        AND DATE_ADD(DATE(s.timeSent), INTERVAL (CASE c.carrierType
                                                   WHEN 'Ocean Freight' THEN 30
                                                   WHEN 'Air Freight' THEN 5
                                                   ELSE 3 END) DAY) <= ?`, [day, day]);

    // ---- 2. orders ship --------------------------------------------------
    const capacity = new Map((await t('SELECT facilityID, orderProcessingCapacity FROM Storage'))
      .map((r) => [r.facilityID, r.orderProcessingCapacity]));
    const waiting = await t(`
      SELECT o.orderID, o.deliveryTier, o.city, o.province
      FROM Orders o
      WHERE o.shipmentID IS NULL AND o.orderDate <= ?
      ORDER BY o.estimatedDeliveryDate,
               CASE o.deliveryTier WHEN 'Same-Day' THEN 0 WHEN 'Express' THEN 1 ELSE 2 END,
               o.orderID`, [day]);
    let [{ nextShipment }] = await t('SELECT COALESCE(MAX(shipmentID), 0) + 1 AS nextShipment FROM OrderShipment FOR UPDATE');
    const open = new Map();        // "warehouse|sameDay" -> { shipmentID, orders }
    const blocked = [];            // orders no warehouse can fill right now
    let shipped = 0;
    let shipmentsCreated = 0;
    let atCapacity = 0;
    let rotation = 0;

    for (const o of waiting) {
      // warehouses holding every product of the order, closest first
      const candidates = await t(`
        SELECT w.facilityID
        FROM Storage w
        JOIN Facility f ON f.facilityID = w.facilityID
        WHERE NOT EXISTS (SELECT 1 FROM OrderContains oc
                          WHERE oc.orderID = ?
                            AND NOT EXISTS (SELECT 1 FROM Inventory i
                                            WHERE i.facilityID = w.facilityID
                                              AND i.productID = oc.productID
                                              AND i.quantityAvailable >= oc.quantity))
        ORDER BY CASE WHEN f.city = ? THEN 0 WHEN f.province = ? THEN 1 ELSE 2 END, w.facilityID`,
      [o.orderID, o.city, o.province]);
      if (!candidates.length) { blocked.push(o); continue; }
      const pick = candidates.find((c) => capacity.get(c.facilityID) > 0);
      if (!pick) { atCapacity++; continue; }

      const sameDay = o.deliveryTier === 'Same-Day';
      const key = `${pick.facilityID}|${sameDay}`;
      let shipment = open.get(key);
      if (!shipment || shipment.orders >= ORDERS_PER_SHIPMENT) {
        const carriers = sameDay ? SAME_DAY_CARRIERS : PARCEL_CARRIERS;
        const carrierID = carriers[rotation++ % carriers.length];
        shipment = { shipmentID: nextShipment++, orders: 0 };
        await t(`INSERT INTO OrderShipment (shipmentID, trackingNumber, timeSent, storageID, carrierID)
                 VALUES (?, ?, TIMESTAMP(?, ?), ?, ?)`,
        [shipment.shipmentID, `SIM${day.replace(/-/g, '')}${shipment.shipmentID}`, day,
          sameDay ? '08:30:00' : '15:00:00', pick.facilityID, carrierID]);
        open.set(key, shipment);
        shipmentsCreated++;
      }
      await t('UPDATE Orders SET shipmentID = ? WHERE orderID = ?', [shipment.shipmentID, o.orderID]);
      shipment.orders++;
      capacity.set(pick.facilityID, capacity.get(pick.facilityID) - 1);
      shipped++;
    }

    // ---- 3. packages arrive ---------------------------------------------
    const delivered = await t(`
      UPDATE Orders o
      JOIN OrderShipment s ON s.shipmentID = o.shipmentID
      JOIN Facility f      ON f.facilityID = s.storageID
      SET o.actualDeliveryDate = ?
      WHERE o.actualDeliveryDate IS NULL
        AND DATE_ADD(DATE(s.timeSent), INTERVAL (CASE WHEN f.city = o.city THEN 0
                                                      WHEN f.province = o.province THEN 1
                                                      ELSE 3 END) DAY) <= ?`, [day, day]);

    // ---- 4. restock what blocks waiting orders ---------------------------
    let [{ nextPurchase }] = await t('SELECT COALESCE(MAX(purchaseID), 0) + 1 AS nextPurchase FROM SourcingPurchase FOR UPDATE');
    let [{ nextInbound }] = await t('SELECT COALESCE(MAX(shipmentID), 0) + 1 AS nextInbound FROM InventoryShipment FOR UPDATE');
    const done = new Set();        // "warehouse|product" restocked in this run
    let restocks = 0;
    for (const o of blocked) {
      if (restocks >= MAX_RESTOCKS) break;
      // send the missing products to the closest warehouse that already has the most of the order
      const [target] = await t(`
        SELECT w.facilityID
        FROM Storage w
        JOIN Facility f ON f.facilityID = w.facilityID
        ORDER BY (SELECT COUNT(*) FROM OrderContains oc
                  JOIN Inventory i ON i.productID = oc.productID AND i.facilityID = w.facilityID
                                  AND i.quantityAvailable >= oc.quantity
                  WHERE oc.orderID = ?) DESC,
                 CASE WHEN f.city = ? THEN 0 WHEN f.province = ? THEN 1 ELSE 2 END,
                 w.facilityID
        LIMIT 1`, [o.orderID, o.city, o.province]);
      // products the target is missing and is not already waiting for
      const missing = await t(`
        SELECT oc.productID, oc.quantity, p.category
        FROM OrderContains oc
        JOIN Product p ON p.productID = oc.productID
        WHERE oc.orderID = ?
          AND NOT EXISTS (SELECT 1 FROM Inventory i
                          WHERE i.facilityID = ? AND i.productID = oc.productID
                            AND i.quantityAvailable >= oc.quantity)
          AND NOT EXISTS (SELECT 1 FROM InventoryShipment s
                          JOIN InventoryShipmentContains c ON c.shipmentID = s.shipmentID
                          WHERE s.timeArrived IS NULL AND s.destinationFacilityID = ?
                            AND c.productID = oc.productID)`, [o.orderID, target.facilityID, target.facilityID]);
      for (const m of missing) {
        const key = `${target.facilityID}|${m.productID}`;
        if (done.has(key) || restocks >= MAX_RESTOCKS) continue;
        // the factory that made it last, or one that makes this category
        const [factory] = await t(`
          SELECT f.facilityID, f.country
          FROM Factory fa
          JOIN Facility f ON f.facilityID = fa.facilityID
          LEFT JOIN (SELECT factoryID, MAX(purchaseDate) AS lastBought
                     FROM SourcingPurchase WHERE productID = ?
                     GROUP BY factoryID) AS past ON past.factoryID = fa.facilityID
          WHERE past.factoryID IS NOT NULL OR fa.productionType = ?
          ORDER BY past.lastBought DESC, f.facilityID
          LIMIT 1`, [m.productID, PRODUCTION_TYPE[m.category]]);
        if (!factory) continue;
        const units = Math.max(30, m.quantity * 5);
        await t(`INSERT INTO SourcingPurchase (purchaseID, productID, factoryID, purchaseDate, quantityPurchased, unitCost)
                 SELECT ?, p.productID, ?, ?, ?, ROUND(p.listingPrice * 0.4, 2) FROM Product p WHERE p.productID = ?`,
        [nextPurchase++, factory.facilityID, day, units, m.productID]);
        const inboundID = nextInbound++;
        await t(`INSERT INTO InventoryShipment (shipmentID, timeSent, timeArrived, originFacilityID,
                                                destinationFacilityID, carrierID)
                 VALUES (?, TIMESTAMP(?, '10:00:00'), NULL, ?, ?, ?)`,
        [inboundID, day, factory.facilityID, target.facilityID, OVERSEAS.includes(factory.country) ? AIR_FREIGHT : TRUCK_FREIGHT]);
        await t('INSERT INTO InventoryShipmentContains (shipmentID, productID, quantity) VALUES (?, ?, ?)',
          [inboundID, m.productID, units]);
        done.add(key);
        restocks++;
      }
    }

    const statuses = await t(`
      SELECT CASE WHEN shipmentID IS NULL THEN 'Processing'
                  WHEN actualDeliveryDate IS NULL THEN 'Shipped' ELSE 'Delivered' END AS status,
             COUNT(*) AS orders
      FROM Orders GROUP BY status`);
    return {
      arrived: arrived.affectedRows,
      shipped,
      shipments: shipmentsCreated,
      delivered: delivered.affectedRows,
      restocks,
      waitingForStock: blocked.length,
      waitingForCapacity: atCapacity,
      statuses: Object.fromEntries(statuses.map((s) => [s.status, s.orders])),
    };
  });

  clock.set(day);                 // only after the transaction committed
  return { today: day, ...result };
}));

module.exports = router;
