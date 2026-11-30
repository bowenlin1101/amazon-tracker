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

app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.', sql: [] }));

app.listen(config.port, () => {
  console.log(`Amazon package tracker running at http://localhost:${config.port}`);
  console.log(`Database ${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}, today = ${config.today}`);
});
