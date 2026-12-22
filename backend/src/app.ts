import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import helmet from 'helmet';
import { loadUser, requirePermission, requireUser } from './auth.js';
import { config } from './config.js';
import { db } from './db.js';
import { AppError } from './errors.js';
import { errorHandler } from './http.js';
import { publicAuth, usersRouter } from './modules/auth.js';
import { cashRouter } from './modules/cash.js';
import { catalogRouter } from './modules/catalog.js';
import { productionRouter } from './modules/production.js';
import { purchasesRouter } from './modules/purchases.js';
import { exportRouter, reportsRouter } from './modules/reports.js';
import { salesRouter } from './modules/sales.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: config.secureCookies ? [] : null },
    },
    strictTransportSecurity: config.secureCookies,
  }));

  const api = express.Router();
  api.get('/health', async (_req, res) => { await db.one('SELECT 1'); res.json({ ok: true }); });
  api.use(express.json({ limit: '2mb' }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(loadUser);
  api.use('/auth', publicAuth);
  api.get('/backup', (req, res) => {
    requirePermission(requireUser(req), 'settings.manage');
    const dump = spawn('pg_dump', ['--format=custom', '--no-owner', config.databaseUrl]);
    let started = false, log = '';
    dump.stderr.on('data', (d) => { log += d; });
    dump.on('error', () => { if (!res.headersSent) errorHandler(new AppError(501, 'Este servidor no puede crear la copia desde aquí', 'no_backup'), req, res, () => {}); });
    dump.stdout.on('data', (chunk) => {
      if (!started) { started = true; res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="chiflitos-${new Date().toISOString().slice(0, 10)}.dump"` }); }
      if (!res.write(chunk)) { dump.stdout.pause(); res.once('drain', () => dump.stdout.resume()); }
    });
    dump.on('close', (code) => {
      if (code === 0) { res.end(); return; }
      console.error('Falló la copia de seguridad', log.replaceAll(config.databaseUrl, '***'));
      // A medio envío se corta la conexión, para que nadie guarde una copia incompleta creyendo que sirve.
      if (res.headersSent) res.destroy();
      else errorHandler(new AppError(500, 'No se pudo crear la copia. Intenta otra vez.', 'backup_failed'), req, res, () => {});
    });
  });
  for (const r of [exportRouter, usersRouter, catalogRouter, productionRouter, salesRouter, cashRouter, purchasesRouter, reportsRouter]) api.use(r);
  api.use((_req, _res, next) => next(new AppError(404, 'Esa dirección no existe', 'not_found')));
  app.use('/api', api);

  if (config.staticDir) {
    const dir = path.resolve(config.staticDir);
    app.use(express.static(dir, {
      setHeaders: (res, file) => res.set('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }));
    app.get('/{*path}', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(path.join(dir, 'index.html')); });
  }
  app.use(errorHandler);
  return app;
}
