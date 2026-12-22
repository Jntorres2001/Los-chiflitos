import pg from 'pg';
import { config } from './config.js';

// Fechas sin hora como texto, para que no cambien de día por la zona horaria.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
// count(*) y sumas de enteros. NUMERIC se queda como texto: nunca pasa por coma flotante.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  options: `-c timezone=${config.timezone}`,
});
pool.on('error', (e) => console.error('Conexión inactiva perdida', e.message));

export class Db {
  constructor(private q: pg.Pool | pg.PoolClient) {}
  async rows<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.q.query(sql, params)).rows as T[];
  }
  async one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }
  /** INSERT sencillo; devuelve la fila creada. Los nombres de columnas vienen siempre del código. */
  async insert<T = any>(table: string, values: Record<string, unknown>): Promise<T> {
    const keys = Object.keys(values).filter((k) => values[k] !== undefined);
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`;
    return (await this.rows<T>(sql, keys.map((k) => values[k])))[0];
  }
}
export const db = new Db(pool);

/**
 * Ejecuta todo o nada. Las escrituras del negocio van de una en una (candado global):
 * con dos o tres teléfonos a la vez no se nota, y elimina las carreras sobre stock, saldos y caja.
 */
export async function transaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(20240001)');
    const result = await fn(new Db(client));
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Lecturas que deben ver todas la misma foto de los datos. */
export async function snapshot<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return await fn(new Db(client));
  } finally {
    await client.query('COMMIT').catch(() => {});
    client.release();
  }
}
