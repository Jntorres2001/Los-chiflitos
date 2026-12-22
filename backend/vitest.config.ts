import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    // Base de datos exclusiva de pruebas: se borra en cada corrida.
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://chiflitos:chiflitos@localhost:5432/chiflitos_test', SETUP_CODE: 'prueba-123' },
    fileParallelism: false,
    testTimeout: 20000,
  },
});
