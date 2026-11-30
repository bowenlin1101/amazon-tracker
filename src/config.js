// Settings for the app. Override any of them with environment variables,
// e.g.  DB_PASSWORD=secret npm start
module.exports = {
  port: Number(process.env.PORT || 3000),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'amazon_tracker',
  },
  // The data is a snapshot taken on this day, so the app treats it as
  // "today" (new orders are placed on it, statuses are judged against it).
  today: process.env.APP_TODAY || '2026-11-19',
};
