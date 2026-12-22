import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';

export const app = createApp();
export { db, pool };

export async function reset() {
  const name = (await db.one('SELECT current_database() AS n')).n as string;
  if (!name.endsWith('_test')) throw new Error('Las pruebas solo corren en una base que termine en _test');
  await db.rows('DROP SCHEMA public CASCADE');
  await db.rows('CREATE SCHEMA public');
  await migrate();
}
export class Client {
  cookie = '';
  async login(username: string, password: string) {
    const r = await request(app).post('/api/auth/login').send({ username, password });
    if (r.status === 200) this.cookie = r.headers['set-cookie'][0].split(';')[0];
    return r;
  }
  get(url: string) { return request(app).get(`/api${url}`).set('Cookie', this.cookie); }
  post(url: string, body: unknown, key: string = randomUUID()) { return request(app).post(`/api${url}`).set('Cookie', this.cookie).set('Idempotency-Key', key).send(body as object); }
  put(url: string, body: unknown) { return request(app).put(`/api${url}`).set('Cookie', this.cookie).set('Idempotency-Key', randomUUID()).send(body as object); }
  /** Envía y exige que salga bien. */
  async ok(url: string, body: unknown) {
    const r = await this.post(url, body);
    if (r.status !== 200) throw new Error(`${url} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async read(url: string) {
    const r = await this.get(url);
    if (r.status !== 200) throw new Error(`${url} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
}
export const people = { admin: { name: 'Admin', username: 'admin', password: 'clave-admin-1' }, seller: { name: 'Vende', username: 'vende', password: 'clave-vende-1' } };
export async function start() {
  await reset();
  const r = await request(app).post('/api/auth/setup').send({ code: 'prueba-123', ...people });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  const admin = new Client(), seller = new Client();
  await admin.login('admin', people.admin.password);
  await seller.login('vende', people.seller.password);
  const lists = await admin.read('/lists');
  const unit = Object.fromEntries(lists.units.map((u: any) => [u.code, u.id]));
  const products = await admin.read('/products');
  const ingredients = await admin.read('/ingredients');
  const P = (name: string) => products.find((p: any) => p.name === name);
  const I = (name: string) => ingredients.find((p: any) => p.name === name).id as number;
  const setPrice = (name: string, price: string) => admin.put(`/products/${P(name).id}`, { name, categoryId: P(name).category_id, price, stockMode: P(name).stock_mode }).expect(200);
  const stock = async (table: 'products' | 'ingredients', id: number) => db.one(`SELECT stock_qty, avg_cost FROM ${table} WHERE id=$1`, [id]);
  return { admin, seller, lists, unit, P, I, setPrice, stock, CASH: 1, BANK: 2 };
}
