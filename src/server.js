// Entry point: serves the web pages in public/ and the JSON API under /api.
const path = require('path');
const express = require('express');
const config = require('./config');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist')));

app.use('/api', require('./routes/meta'));          // pickers, tracking, reset
app.use('/api/buyer', require('./routes/buyer'));
app.use('/api/seller', require('./routes/seller'));
app.use('/api/ops', require('./routes/operations'));
app.use('/api/map', require('./routes/map'));
app.use('/api/simulate', require('./routes/simulate'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.', sql: [] }));

// If days were simulated before a restart, carry on from the latest date in
// the data (the day simulation writes shipments and purchases dated "today").
async function resumeClock() {
  const clock = require('./clock');
  const { pool } = require('./db/pool');
  try {
    const [[row]] = await pool.query(`
      SELECT GREATEST(COALESCE((SELECT MAX(DATE(timeSent)) FROM OrderShipment), '1970-01-01'),
                      COALESCE((SELECT MAX(purchaseDate) FROM SourcingPurchase), '1970-01-01'),
                      COALESCE((SELECT MAX(orderDate) FROM Orders), '1970-01-01')) AS latest`);
    if (row.latest > config.today) clock.set(String(row.latest).slice(0, 10));
  } catch {
    // database not loaded yet: keep the snapshot date
  }
  return clock.today();
}

app.listen(config.port, async () => {
  const today = await resumeClock();
  console.log(`Amazon package tracker running at http://localhost:${config.port}`);
  console.log(`Database ${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}, today is ${today}`);
});
