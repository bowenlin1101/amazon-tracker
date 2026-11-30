// Runs a .sql file (such as the dump) through mysql2. The mysql command-line
// client understands DELIMITER lines (used around trigger bodies); mysql2 does
// not, so this splits the file into statements itself.
const fs = require('fs');

function splitStatements(text) {
  const statements = [];
  let delimiter = ';';
  let current = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (m) {
      delimiter = m[1];
      continue;
    }
    current.push(line);
    if (line.trimEnd().endsWith(delimiter)) {
      let stmt = current.join('\n').trimEnd();
      stmt = stmt.slice(0, stmt.length - delimiter.length).trim();
      if (stmt) statements.push(stmt);
      current = [];
    }
  }
  const rest = current.join('\n').trim();
  if (rest) statements.push(rest);
  // drop statements that are only comments
  return statements.filter((s) => s.split('\n').some((l) => l.trim() && !l.trim().startsWith('--')));
}

async function loadSqlFile(conn, file) {
  const statements = splitStatements(fs.readFileSync(file, 'utf8'));
  for (const s of statements) await conn.query(s);
  return statements.length;
}

module.exports = { splitStatements, loadSqlFile };
