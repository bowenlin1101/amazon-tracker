// The "Show SQL" panel: lists the statements each request ran, newest first.
const MAX_ENTRIES = 25;
const entries = [];

const KEYWORDS = /\b(SELECT|FROM|WHERE|JOIN|LEFT|INNER|ON|GROUP BY|ORDER BY|HAVING|LIMIT|INSERT INTO|VALUES|UPDATE|SET|DELETE|AND|OR|NOT|EXISTS|IN|AS|CASE|WHEN|THEN|ELSE|END|WITH|UNION|DISTINCT|COUNT|SUM|AVG|MAX|MIN|COALESCE|BETWEEN|LIKE|IS|NULL|ALL|START TRANSACTION|COMMIT|ROLLBACK|FOR UPDATE)\b/g;

function escape(s) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function highlight(sql) {
  return escape(sql).replace(KEYWORDS, '<b>$1</b>');
}

function render() {
  const body = document.getElementById('sqlBody');
  document.getElementById('sqlCount').textContent = entries.reduce((n, e) => n + e.sql.length, 0);
  if (!entries.length) {
    body.innerHTML = '<p class="muted pad">Use the app; every query and change it makes appears here.</p>';
    return;
  }
  body.innerHTML = entries.map((e) => `
    <section class="sql-entry ${e.error ? 'failed' : ''}">
      <div class="sql-entry-head">
        <span>${escape(e.label)}</span><span class="muted">${e.time}</span>
      </div>
      ${e.error ? `<div class="sql-error">${escape(e.error)}</div>` : ''}
      ${e.sql.map((s) => `
        <div class="sql-stmt">
          <pre>${highlight(s.sql)}</pre>
          <div class="sql-meta">
            ${s.params && s.params.length ? `<span>params: ${escape(JSON.stringify(s.params))}</span>` : ''}
            ${s.error ? `<span class="bad">error: ${escape(s.error)}</span>` : ''}
            ${s.rows !== undefined ? `<span>${s.rows} row${s.rows === 1 ? '' : 's'}</span>` : ''}
            ${s.affected !== undefined ? `<span>${s.affected} row${s.affected === 1 ? '' : 's'} affected</span>` : ''}
            ${s.ms !== undefined ? `<span>${s.ms} ms</span>` : ''}
          </div>
        </div>`).join('')}
    </section>`).join('');
}

export function recordSql(label, sql, error) {
  if (!sql.length && !error) return;
  entries.unshift({ label, sql, error, time: new Date().toLocaleTimeString() });
  entries.length = Math.min(entries.length, MAX_ENTRIES);
  render();
}

export function initSqlPanel() {
  const panel = document.getElementById('sqlPanel');
  document.getElementById('sqlToggle').onclick = () => panel.classList.toggle('open');
  document.getElementById('sqlClose').onclick = () => panel.classList.remove('open');
  document.getElementById('sqlClear').onclick = () => { entries.length = 0; render(); };
  render();
}
