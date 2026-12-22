import { createApp } from './app.js';
import { config } from './config.js';
import { db, pool } from './db.js';
import { migrate } from './migrate.js';

await migrate();
const clean = () => db.rows(`WITH a AS (DELETE FROM idempotency_keys WHERE created_at < now() - interval '30 days'), b AS (DELETE FROM login_attempts WHERE created_at < now() - interval '30 days')
  DELETE FROM user_sessions WHERE expires_at < now() - interval '30 days'`).catch((e) => console.error('Limpieza', e.message));
await clean();
setInterval(clean, 86400_000).unref();

const server = createApp().listen(config.port, () => console.log(`Los Chiflitos escuchando en el puerto ${config.port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => pool.end().then(() => process.exit(0))));
