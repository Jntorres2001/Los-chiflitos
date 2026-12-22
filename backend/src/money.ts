import { Decimal } from 'decimal.js';
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export type Num = Decimal | string | number;
export const D = (v: Num | null | undefined) => new Decimal(v ?? 0);
export const money = (v: Num) => D(v).toDecimalPlaces(2);
export const qty4 = (v: Num) => D(v).toDecimalPlaces(4);
export const sum = (list: Num[]) => list.reduce<Decimal>((a, b) => a.plus(b), D(0));
/** "$3.00", para textos del historial. */
export const usd = (v: Num) => `$${money(v).toFixed(2)}`;
/** Cantidad sin ceros de más: "2.5", "20". */
export const fmtQty = (v: Num) => D(v).toDecimalPlaces(3).toString();
