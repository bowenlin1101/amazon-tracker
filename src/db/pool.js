// Database access. Every statement goes through run(), which times it and
// records it, so each API response can show the SQL that produced it.
const mysql = require('mysql2/promise');
const config = require('../config');

const pool = mysql.createPool({
  ...config.db,
  dateStrings: true,        // keep DATE / DATETIME as 'YYYY-MM-DD' strings
  decimalNumbers: true,     // DECIMAL columns come back as numbers
  connectionLimit: 10,
});

// Removes the indentation the SQL has in the source code, for display.
function tidy(sql) {
  const ownLine = /^\s*\n/.test(sql);    // statement starts on the line after the backtick
  const lines = sql.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
  const rest = ownLine ? lines : lines.slice(1);
  const indents = rest.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  if (ownLine) return lines.map((l) => l.slice(cut)).join('\n');
  // the first line sits right after the backtick: indent the rest a little under it
  return [lines[0].trim(), ...lines.slice(1).map((l) => l.slice(Math.max(cut - 2, 0)))].join('\n');
}

// A log collects the statements run while handling one request.
function newLog() {
  return [];
}

async function run(conn, log, sql, params = []) {
  const start = process.hrtime.bigint();
  try {
    const [rows] = await conn.query(sql, params);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    log.push({
      sql: tidy(sql),
      params,
      ms: Math.round(ms * 10) / 10,
      rows: Array.isArray(rows) ? rows.length : undefined,
      affected: Array.isArray(rows) ? undefined : rows.affectedRows,
    });
    return rows;
  } catch (err) {
    log.push({ sql: tidy(sql), params, error: err.sqlMessage || err.message });
    throw err;
  }
}

// Run fn(q) where q(sql, params) executes one statement on a pooled connection.
async function withConnection(log, fn) {
  const conn = await pool.getConnection();
  try {
    return await fn((sql, params) => run(conn, log, sql, params));
  } finally {
    conn.release();
  }
}

// Same, inside a transaction: everything is rolled back if anything fails
// (including a trigger that raises an error).
async function withTransaction(log, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    log.push({ sql: 'START TRANSACTION' });
    const result = await fn((sql, params) => run(conn, log, sql, params));
    await conn.commit();
    log.push({ sql: 'COMMIT' });
    return result;
  } catch (err) {
    await conn.rollback();
    log.push({ sql: 'ROLLBACK' });
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, newLog, withConnection, withTransaction };
