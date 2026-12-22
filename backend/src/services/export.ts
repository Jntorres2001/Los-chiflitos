import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { config } from '../config.js';
import { D } from '../money.js';
import type { Report } from '../modules/reports.js';

const dateFmt = new Intl.DateTimeFormat('es-EC', { timeZone: config.timezone, day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('es-EC', { timeZone: config.timezone, hour: '2-digit', minute: '2-digit', hour12: false });

function text(v: unknown, type: string): string {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'money') { const d = D(v as string); return `${d.isNegative() ? '-' : ''}$${d.abs().toFixed(2)}`; }
  if (type === 'qty') return D(v as string).toDecimalPlaces(3).toString();
  if (type === 'percent') return `${D(v as string).toFixed(1)}%`;
  if (type === 'date') return typeof v === 'string' ? v.split('-').reverse().join('/') : dateFmt.format(v as Date);
  if (type === 'datetime') return `${dateFmt.format(v as Date)} ${timeFmt.format(v as Date)}`;
  return String(v);
}

export async function toXlsx(r: Report, business: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '), { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.addRow([business]).font = { bold: true, size: 14 };
  ws.addRow([`${r.title}. ${r.subtitle ?? ''}`]);
  ws.addRow([r.note ?? '']);
  const header = ws.addRow(r.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6B45' } }; });
  const cell = (v: any, type: string) => (v === null || v === undefined || v === '' ? null : ['money', 'qty'].includes(type) ? D(v).toDecimalPlaces(type === 'money' ? 2 : 3).toNumber() : type === 'percent' ? D(v).div(100).toNumber() : text(v, type));
  for (const row of r.rows) ws.addRow(r.columns.map((c) => cell(row[c.key], c.type)));
  if (r.totals) ws.addRow(r.columns.map((c, i) => (r.totals![c.key] !== undefined ? cell(r.totals![c.key], c.type) : i === 0 ? 'TOTAL' : null))).font = { bold: true };
  r.columns.forEach((c, i) => {
    const column = ws.getColumn(i + 1);
    if (c.type === 'money') column.numFmt = '"$"#,##0.00;[Red]-"$"#,##0.00';
    if (c.type === 'percent') column.numFmt = '0.0%';
    column.width = Math.min(60, Math.max(12, c.label.length + 2, ...r.rows.slice(0, 200).map((x) => text(x[c.key], c.type).length + 2)));
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(r: Report, business: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: r.columns.length > 5 ? 'landscape' : 'portrait', margin: 36, bufferPages: true, info: { Title: r.title, Author: business } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    // Las fuentes incluidas en PDF solo tienen letras latinas; se cambian los símbolos que no existen.
    const safe = (s: string) => s.replace(/→/g, 'a').replace(/−/g, '-').replace(/[^\x20-\xff–—’“”…•\n]/g, '');
    const width = doc.page.width - 72, bottom = doc.page.height - 50;
    doc.fillColor('#1F6B45').font('Helvetica-Bold').fontSize(18).text(safe(business));
    doc.fillColor('#222').fontSize(13).text(safe(r.title));
    doc.font('Helvetica').fontSize(10).fillColor('#555').text(safe(r.subtitle ?? ''));
    if (r.note) doc.text(safe(r.note), { width });
    doc.moveDown(0.8);

    doc.fontSize(9);
    const right = (t: string) => ['money', 'qty', 'percent'].includes(t);
    const natural = r.columns.map((c) => Math.min(260, Math.max(doc.font('Helvetica-Bold').widthOfString(safe(c.label)), ...r.rows.slice(0, 300).map((x) => doc.font('Helvetica').widthOfString(safe(text(x[c.key], c.type))))) + 14));
    const totalWidth = natural.reduce((a, b) => a + b, 0);
    const widths = natural.map((w) => (w * width) / totalWidth);
    let y = doc.y;
    const draw = (cells: string[], opts: { bold?: boolean; fill?: string; color?: string }) => {
      doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i] - 10 }))) + 8;
      if (y + h > bottom) { doc.addPage(); y = 36; if (!opts.fill || opts.fill !== '#1F6B45') head(); }
      if (opts.fill) doc.rect(36, y, width, h).fill(opts.fill);
      let x = 36;
      cells.forEach((c, i) => { doc.fillColor(opts.color ?? '#222').text(c, x + 5, y + 4, { width: widths[i] - 10, align: right(r.columns[i].type) ? 'right' : 'left' }); x += widths[i]; });
      y += h;
    };
    const head = () => draw(r.columns.map((c) => safe(c.label)), { bold: true, fill: '#1F6B45', color: '#fff' });
    head();
    r.rows.forEach((row, i) => draw(r.columns.map((c) => safe(text(row[c.key], c.type))), { fill: i % 2 ? '#FFF6DF' : undefined }));
    if (!r.rows.length) { doc.font('Helvetica').fillColor('#555').text('No hay movimientos en estas fechas.', 41, y + 8); y += 26; }
    if (r.totals && r.rows.length) draw(r.columns.map((c, i) => (r.totals![c.key] !== undefined ? text(r.totals![c.key], c.type) : i === 0 ? 'TOTAL' : '')), { bold: true, fill: '#FFD977' });
    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor('#777').text(`Página ${i + 1} de ${pages} · Generado el ${text(new Date(), 'datetime')}`, 36, doc.page.height - 30, { width, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}
