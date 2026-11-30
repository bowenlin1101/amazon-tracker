// The app's "today". It starts at the snapshot date (config.today) and moves
// forward one day each time the day simulation runs (routes/simulate.js).
// Resetting the demo data puts it back.
const config = require('./config');

let today = config.today;

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

module.exports = {
  today: () => today,
  set: (iso) => { today = iso; },
  reset: () => { today = config.today; },
  addDays,
};
