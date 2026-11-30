// Talks to the backend. Every response carries the SQL that ran; it is
// handed to the SQL panel. Errors become exceptions with a readable message.
import { recordSql } from './sqlpanel.js';

async function request(method, url, body, label) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Is it running?');
  }
  let payload;
  try {
    payload = await res.json();
  } catch {
    throw new Error(`The server sent an unexpected response (${res.status}).`);
  }
  recordSql(label || `${method} ${url}`, payload.sql || [], payload.error);
  if (!res.ok || payload.error) throw new Error(payload.error || `Request failed (${res.status}).`);
  return payload.data;
}

export const api = {
  get: (url, label) => request('GET', url, null, label),
  post: (url, body, label) => request('POST', url, body || {}, label),
  del: (url, body, label) => request('DELETE', url, body || {}, label),
};

// Builds a query string from an object, skipping empty values.
export function qs(params) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : '';
}
