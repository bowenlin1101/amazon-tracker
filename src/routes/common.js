// Helpers shared by every route: request handling, input validation and
// turning database errors into messages the user can read.
const { newLog, withConnection, withTransaction } = require('../db/pool');
const clock = require('../clock');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

// handler(req, ctx) returns the data to send. ctx.q runs one statement;
// ctx.tx(fn) runs fn(q) inside a transaction. Every statement is logged and
// returned as `sql` so the page can show what ran.
function route(handler) {
  return async (req, res) => {
    const log = newLog();
    const ctx = {
      today: clock.today(),
      q: (sql, params) => withConnection(log, (q) => q(sql, params)),
      tx: (fn) => withTransaction(log, fn),
    };
    try {
      const data = await handler(req, ctx);
      res.json({ data, sql: ctx.logLimit ? shorten(log, ctx.logLimit) : log });
    } catch (err) {
      res.status(statusFor(err)).json({ error: messageFor(err), sql: log });
      if (statusFor(err) >= 500) console.error(err);
    }
  };
}

// Keep the first statements of a long log and say how many were left out.
function shorten(log, limit) {
  if (log.length <= limit) return log;
  return [...log.slice(0, limit), { sql: `-- … and ${log.length - limit} more statements` }];
}

function statusFor(err) {
  if (err instanceof HttpError) return err.status;
  if (err.errno === 1644) return 409;               // raised by one of our triggers
  if ([1062, 1451, 1452, 3819, 1369, 1406, 1264].includes(err.errno)) return 409;
  return 500;
}

function messageFor(err) {
  if (err instanceof HttpError) return err.message;
  switch (err.errno) {
    case 1644: return err.sqlMessage;                           // trigger message
    case 1062: return 'That value already exists (duplicate key).';
    case 1451: return 'That row is still referenced by other data, so it cannot be removed.';
    case 1452: return 'That refers to something that does not exist.';
    case 3819: return `A value breaks a rule of the database: ${err.sqlMessage}`;
    case 1369: return 'The view only accepts Active listings (CHECK OPTION).';
    case 1406: return 'A value is too long for its column.';
    case 1264: return 'A number is out of range.';
    case 'ECONNREFUSED': return 'Cannot reach the database. Is MySQL running?';
    default: return err.sqlMessage || err.message || 'Something went wrong.';
  }
}

// ---- input validation -------------------------------------------------
function int(value, name, { min = 1, max = 1e9, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw bad(`${name} is required.`);
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

function num(value, name, { min = 0, max = 1e9, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw bad(`${name} is required.`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} must be a number from ${min} to ${max}.`);
  return n;
}

function text(value, name, { max = 255, optional = false, pattern, hint } = {}) {
  const s = (value ?? '').toString().trim();
  if (!s) {
    if (optional) return null;
    throw bad(`${name} is required.`);
  }
  if (s.length > max) throw bad(`${name} must be at most ${max} characters.`);
  if (pattern && !pattern.test(s)) throw bad(`${name} ${hint || 'is not valid'}.`);
  return s;
}

function date(value, name, { optional = true } = {}) {
  if (!value) {
    if (optional) return null;
    throw bad(`${name} is required.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw bad(`${name} must be a date (YYYY-MM-DD).`);
  return value;
}

function oneOf(value, name, options, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!options.includes(value)) throw bad(`${name} must be one of: ${options.join(', ')}.`);
  return value;
}

module.exports = { route, bad, notFound, int, num, text, date, oneOf };
