# Package Tracker – SE3309 Assignment 4, Group 15

A web interface to our Amazon package tracker database (Assignments 1–3). It
has four views:

- **Buyer:** a customer shopping, ordering, tracking and refunding.
- **Seller:** a supplier managing listings and restocking.
- **Operations:** staff and managers running reports, shipping orders and receiving stock.
- **Map:** the supply network, and any order's journey from factory to customer.

Every page shows the SQL it ran: click **Show SQL** in the top bar.

## Run it

You need Node.js 18+ and MySQL 8 (the server from Assignment 3 works).

```bash
cd src
npm install
DB_PASSWORD=your_mysql_password npm run reset-db   # load dump/amazon_tracker_dump.sql
DB_PASSWORD=your_mysql_password npm start          # http://localhost:3000
```

On Windows PowerShell, set the password first with
`$env:DB_PASSWORD="your_mysql_password"`, then run `npm run reset-db` and `npm start`.

Other settings, all optional:
- `DB_HOST` (default `127.0.0.1`)
- `DB_PORT` (default `3306`)
- `DB_USER` (default `root`)
- `DB_NAME` (default `amazon_tracker`)
- `PORT` (default `3000`)

The data is a snapshot taken on **2026-11-19**, so the app starts on that day.
**Next day ›** in the top bar moves forward one day at a time (see
`src/routes/simulate.js`). The fixed travel times are:
- inventory: truck 3 days, air 5, sea 30;
- parcels: same city 0 days, same province 1, further 3. New orders are placed on it, and statuses and late deliveries are
judged against it. **Reset demo data** in the top bar reloads the dump, which
undoes everything done during a demo. The map needs internet access for its
background tiles.

## Folders

```
dump/amazon_tracker_dump.sql   tables, data, 6 triggers, 2 views
src/server.js                  Express app: static pages + /api
src/config.js                  database settings and the starting date
src/clock.js                   the app's current date (moved by Next day)
src/db/pool.js                 connection pool; logs every statement it runs
src/db/reset.js, loadSql.js    rebuild the database from the dump
src/routes/common.js           input validation, readable SQL errors
src/routes/buyer.js            Buyer API
src/routes/seller.js           Seller API
src/routes/operations.js       Operations API
src/routes/map.js              Map API
src/routes/simulate.js         Next day: one day of arrivals, shipping, deliveries, restocking
src/routes/meta.js             pickers, dropdown values, tracking, reset
src/public/                    the web pages (plain JavaScript, no build step)
  js/views/buyer.js, seller.js, ops.js, map.js   one file per view
  js/ui.js, api.js, sqlpanel.js, cities.js        shared helpers
```

## Functionalities

Each row is one option for the user. "Check it" says where in the app you can
see that the action worked.

| # | View | Functionality | Type | SQL features | Check it |
|---|---|---|---|---|---|
| 1 | Buyer | **Product search and filtering:** keyword, category, price range, supplier, in/out of stock; sort by price, popularity or newest; Same-Day eligibility at one of your addresses | Query | View, 3 derived tables (stock, units claimed by unshipped orders, popularity), correlated `EXISTS`, `CASE`, dynamic `ORDER BY` | Results table |
| 2 | Buyer | **Place an order:** saved or new address, delivery tier, several products | INSERT ×3 tables, transaction | `INSERT … SELECT` (estimated date from `DeliveryTier.deliveryDays`, price from the view), stock check, relational division (`NOT EXISTS … NOT EXISTS`) for Same-Day, `FOR UPDATE` | My orders highlights the new order as Processing |
| 3 | Buyer | **Order history** with date, status and product filters | Query | Joins over 5 tables, `GROUP BY`, `HAVING` (fully refunded), `EXISTS`, `CASE` status | List and filters |
| 4 | Buyer | **Refund** chosen units or the whole order | INSERT | `INSERT … SELECT` with correlated subqueries; triggers validate it and restock the warehouse | Order shows "Partly refunded" / "Refunded" with amounts; stock rises in Operations › Inventory |
| 5 | Buyer | **Track a package** by order ID or tracking number | Query | `LEFT JOIN` ×3, `CASE` | Status steps, carrier, warehouse |
| 6 | Buyer | **Recommendations** ("For you") | Query | `IN` subquery, correlated `NOT EXISTS`, `GROUP BY`, date arithmetic | Product cards |
| 7 | Buyer | **Saved addresses:** add / remove | INSERT, DELETE | Correlated count of orders that used each address; the primary key blocks duplicates | Address list |
| 8 | Seller | **Listings and supplier order history** | Query | 3 aggregated derived tables (sales, refunds, stock) joined to Product; monthly `GROUP BY` | Table and chart |
| 9 | Seller | **Post a listing** | INSERT through the view | Insert into `ActiveProductCatalog` (`WITH CHECK OPTION`) | Appears in My listings and in Buyer search |
| 10 | Seller | **Remove / relist a listing** | UPDATE | Status change; removed listings disappear from search and cannot be ordered | Status badge; Buyer search |
| 11 | Seller | **Change prices** in a category by a percentage | UPDATE (many rows) | One `UPDATE` with arithmetic on many rows; past orders keep `unitPriceAtPurchase` | Price preview and listings |
| 12 | Seller | **Restock:** buy from a factory and ship to a warehouse, plus history | INSERT ×3 tables, transaction | Triggers add stock at the factory, then move it onto the shipment; history joins 6 tables | Restock history; Operations › Receive stock |
| 13 | Operations | **Sales reports:** revenue per month, average order value per province, best seller per category, revenue per supplier, busiest warehouses; date and province filters | Query | Derived table of order totals net of refunds, `WITH` + `>= ALL`, `GROUP BY` | Charts and tables |
| 14 | Operations | **Delivery performance:** tiers, late rate per carrier and per warehouse | Query | Conditional aggregation, comparison with an overall scalar subquery | Tables |
| 15 | Operations | **At-risk packages** | Query | `OrderStatusView` + `LEFT JOIN`, `DATEDIFF` | Table |
| 16 | Operations | **Fulfil orders:** find warehouses that hold every product, then ship | Query + INSERT + UPDATE, transaction | Relational division (double `NOT EXISTS`); `trg_order_ship` checks the stock and takes it | Tracking shows Shipped; stock falls in Inventory |
| 17 | Operations | **Record deliveries** | UPDATE | Guarded update (only shipped, undelivered orders) | Tracking shows Delivered; refund button appears |
| 18 | Operations | **Receive stock** | UPDATE (many rows) | `trg_inventory_shipment_arrive` adds the units to the warehouse | Inventory "on the shelf" rises |
| 19 | Operations | **Warehouse inventory** and **clear empty slots** | Query, DELETE | Aggregated derived table of units on the way; `DELETE` with correlated `NOT EXISTS` | Summary counts |
| 20 | Map | **Supply network** | Query | `GROUP BY` origin/destination over all inventory shipments | Map |
| 21 | Map | **Order journey:** factory → warehouse(s) → customer, with a timeline | Query (repeated per hop) | Follows inbound shipments backwards to the factory purchase | Map and timeline |
| 22 | All | **Next day:** moves "today" forward and does that day's work: stock arrives, waiting orders ship from the closest warehouse that has everything (within each warehouse's daily capacity), packages are delivered, and products that block orders are reordered from a factory | UPDATE (multi-table), INSERT, transaction | Multi-table `UPDATE … JOIN` with `DATE_ADD` and `CASE` travel times; relational division per order; all 6 triggers fire | The summary message; statuses, stock and the map dot all change |

Errors never stop the app. Invalid input is rejected with a message before it
reaches the database, for example:
- a bad postal code;
- a price with 3 decimals;
- ordering more than is available.

The database's own rules are also shown as messages:
- a duplicate address (primary key);
- an Inactive listing posted through the view (CHECK OPTION);
- refunding an undelivered order (trigger);
- shipping from a warehouse without the stock (trigger).

## Suggested demo (about 8 minutes)

1. **Buyer › Shop** as a customer. Search, show the Same-Day badges, add two
   products and place an order. My orders highlights it as Processing.
2. **Operations › Fulfil orders.** Pick that order; the app lists only
   warehouses holding every product. Ship it: tracking shows Shipped, and
   **Show SQL** shows the INSERT, the UPDATE and the trigger's work.
3. **Operations › Record deliveries.** Mark it delivered, then go to
   **Buyer › My orders** and use **Refund** on it to refund one unit. It shows Partly refunded.
4. **Seller.** Post a listing, find it in Buyer search, then remove it and
   show it disappear. Restock a product, then **Operations › Receive stock**.
5. **Operations › Sales reports** with a province filter, then
   **Delivery performance** (Canpar and Canada Post are late more often).
6. **Map.** The network, then order **#5461** (China, India and Taiwan →
   Quebec City) and **#5525** (in transit, estimated position).
7. **Next day.** Place an order, then click **Next day ›** a few times. The
   summary says what happened; the order ships by itself, its dot moves along
   the map, and it is delivered a few days later.
8. **Reset demo data.**
