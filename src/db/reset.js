// Rebuilds the database from ../dump/amazon_tracker_dump.sql.
// Used by `npm run reset-db` and by the "Reset demo data" button.
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');
const { loadSqlFile } = require('./loadSql');

const DUMP = path.join(__dirname, '..', '..', 'dump', 'amazon_tracker_dump.sql');

async function resetDatabase() {
  // connect without a default database: the dump creates it
  const { database, ...server } = config.db;
  const conn = await mysql.createConnection({ ...server, multipleStatements: false });
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${database}\``);
    return await loadSqlFile(conn, DUMP);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  const start = Date.now();
  resetDatabase()
    .then((n) => console.log(`Loaded ${n} statements from the dump in ${Date.now() - start} ms.`))
    .catch((err) => {
      console.error('Reset failed:', err.message);
      process.exit(1);
    });
}

module.exports = { resetDatabase };
