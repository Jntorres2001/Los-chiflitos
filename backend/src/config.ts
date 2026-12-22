const env = process.env;
const production = env.NODE_ENV === 'production';

if (production && !env.DATABASE_URL) throw new Error('Falta la variable DATABASE_URL');

export const config = {
  production,
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://chiflitos:chiflitos@localhost:5432/chiflitos',
  /** Código que se pide una sola vez, al crear los primeros usuarios. */
  setupCode: env.SETUP_CODE ?? '',
  /** false solo para usar la app sin HTTPS dentro de la red de casa. */
  secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : production,
  staticDir: env.STATIC_DIR ?? '',
  sessionDays: 30,
  timezone: 'America/Guayaquil',
};
if (production && config.setupCode.length < 6) {
  throw new Error('Falta SETUP_CODE (mínimo 6 caracteres): protege la creación de los primeros usuarios');
}
