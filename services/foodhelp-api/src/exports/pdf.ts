import PDFDocument from 'pdfkit';
import type { Response } from 'express';
import { mealTimeLabel, mealTimes } from '@foodhelp/contracts';

export function streamPdf(response: Response, title: string, rows: string[]): void {
  response.type('application/pdf');
  const document = new PDFDocument({ info: { Title: title, CreationDate: new Date('2000-01-01T00:00:00Z') } });
  document.pipe(response);
  document.fontSize(18).text(title);
  document.moveDown();
  for (const row of rows) document.fontSize(11).text(row);
  document.end();
}

type ShoppingPdfItem = {
  name: string; group: string; unit: string; quantity: string; purchasePending: boolean;
  purchaseLocation?: string;
  purchaseOptions: { quantity: string; purchaseUnit: string; isApproximate: boolean }[];
};
export type ShoppingPdfData = {
  personName: string; days: number; peopleCount: number;
  participants?: { personName?: string; peopleCount?: number }[];
  menu: {
    day: number; mealTime: string; recipeName: string; recipeId?: string;
    prescription?: PrescriptionPdfRow[] | null;
    adaptations?: { personName: string; changes: { group: string; equivalents: string }[] }[];
  }[];
  recipes: { id: string; name: string; mealTime: string; instructions: string[]; personName?: string; baseRecipeId?: string | null; baseName?: string }[];
  items: ShoppingPdfItem[];
};

const colors = { primary: '#1f6f5c', accent: '#e8f3ef', text: '#1f2933', muted: '#6b7680', line: '#d9e2e7', warn: '#a35b00' };
const groupOrder = ['Verduras', 'Frutas', 'Proteinas', 'Lacteos', 'Cereales y leguminosas', 'Grasas', 'Azucar', 'Condimentos', 'Bebidas', 'Antojos'];
const groupLabel = (group: string) => ({ Proteinas: 'Proteínas', Lacteos: 'Lácteos', Azucar: 'Azúcar' }[group] ?? group);
const singular: Record<string, string> = { paquetes: 'paquete', docenas: 'docena', piezas: 'pieza', tazas: 'taza', rebanadas: 'rebanada', cucharadas: 'cucharada', cucharaditas: 'cucharadita', porciones: 'porción', dientes: 'diente' };
const readable = (value: string) => {
  const [numerator, denominator] = value.split('/').map(Number);
  if (!denominator) return value;
  const decimal = numerator / denominator;
  return Number.isInteger(decimal * 100) ? String(decimal) : value;
};
const amount = (value: string, unit: string) => `${readable(value)} ${value === '1' ? singular[unit] ?? unit : unit}`;
type PrescriptionPdfRow = { group: string; equivalents: string; requirementKind: string };
const portions = (value: string) => `${readable(value)} ${value === '1' ? 'porción' : 'porciones'}`;
const prescriptionText = (rows: PrescriptionPdfRow[] | null | undefined) => {
  if (!rows) return 'Sin datos de prescripción';
  return rows.map((row) => row.requirementKind === 'free_guidance' ? `${groupLabel(row.group)} libres` : `${portions(row.equivalents)} de ${groupLabel(row.group)}`).join(' · ') || '—';
};
const adaptationText = (entry: ShoppingPdfData['menu'][number]) => {
  if (!entry.prescription) return '—';
  if (!entry.adaptations?.length) return 'Sin cambios';
  return entry.adaptations.map(({ personName, changes }) => `${personName}: ${changes.map(({ group, equivalents }) => {
    const reduced = equivalents.startsWith('-');
    return `${portions(reduced ? equivalents.slice(1) : equivalents)} ${reduced ? 'menos' : 'más'} de ${groupLabel(group)}`;
  }).join(', ')}`).join('\n');
};

export function streamShoppingPdf(response: Response, data: ShoppingPdfData): void {
  response.type('application/pdf');
  response.setHeader('Content-Disposition', 'attachment; filename="foodhelp-compras.pdf"');
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 54, bottom: 54, left: 54, right: 54 }, bufferPages: true, info: { Title: 'Lista de compras FoodHelp' } });
  doc.pipe(response);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const ensure = (height: number) => { if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

  doc.rect(0, 0, doc.page.width, 96).fill(colors.primary);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('Lista de compras', left, 30);
  doc.font('Helvetica').fontSize(11).text(`${data.personName} · ${data.days} ${data.days === 1 ? 'día' : 'días'} · ${data.peopleCount} ${data.peopleCount === 1 ? 'persona' : 'personas'}`, left, 60);
  doc.y = 120;

  if (data.participants?.length) {
    doc.fillColor(colors.text).font('Helvetica-Bold').fontSize(13).text('Comensales', left);
    doc.moveDown(0.3);
    for (const participant of data.participants) {
      const count = participant.peopleCount ?? 1;
      const label = `${participant.personName ?? data.personName}: ${count} ${count === 1 ? 'persona' : 'personas'}`;
      doc.font('Helvetica').fontSize(10);
      ensure(doc.heightOfString(label, { width }) + 6);
      doc.fillColor(colors.text).text(label, left, doc.y, { width });
      doc.moveDown(0.2);
    }
    doc.moveDown(0.5);
  }
  doc.fillColor(colors.text).font('Helvetica-Bold').fontSize(13).text('Menú', left);
  doc.moveDown(0.4);
  const menuGroups: { firstDay: number; lastDay: number; signature: string; entries: ShoppingPdfData['menu'] }[] = [];
  for (const day of [...new Set(data.menu.map((entry) => entry.day))].sort((leftDay, rightDay) => leftDay - rightDay)) {
    const entries = data.menu.filter((entry) => entry.day === day);
    const signature = JSON.stringify(entries.map((entry) => [entry.mealTime, entry.recipeId ?? entry.recipeName]).sort());
    const previous = menuGroups.at(-1);
    if (previous && previous.lastDay + 1 === day && previous.signature === signature) previous.lastDay = day;
    else menuGroups.push({ firstDay: day, lastDay: day, signature, entries });
  }
  const menuColumns = [{ x: left, width: 70 }, { x: left + 70, width: 120 }, { x: left + 190, width: 140 }, { x: left + 330, width: width - 330 }];
  for (const { firstDay, lastDay, entries } of menuGroups) {
    ensure(40);
    const label = firstDay === lastDay ? `Día ${firstDay}` : `Días ${firstDay}-${lastDay}`;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(colors.primary).text(label, left);
    doc.moveDown(0.2);
    const headerY = doc.y;
    for (const [index, header] of ['Comida', 'Receta', 'Prescripción base', 'Adaptaciones por comensal'].entries()) {
      doc.fillColor(colors.muted).font('Helvetica-Bold').fontSize(8).text(header, menuColumns[index].x, headerY, { width: menuColumns[index].width });
    }
    doc.y = headerY + 14;
    for (const entry of entries) {
      const cells = [mealTimeLabel(entry.mealTime), entry.recipeName, prescriptionText(entry.prescription), adaptationText(entry)];
      const fonts = ['Helvetica-Bold', 'Helvetica', 'Helvetica', 'Helvetica'];
      const rowHeight = Math.max(18, ...cells.map((text, index) => doc.font(fonts[index]).fontSize(9).heightOfString(text, { width: menuColumns[index].width }) + 8));
      ensure(rowHeight);
      const y = doc.y;
      cells.forEach((text, index) => {
        doc.fillColor(index === 0 ? colors.muted : colors.text).font(fonts[index]).fontSize(9).text(text, menuColumns[index].x, y + 4, { width: menuColumns[index].width });
      });
      doc.moveTo(left, y + rowHeight).lineTo(left + width, y + rowHeight).lineWidth(0.4).strokeColor(colors.line).stroke();
      doc.y = y + rowHeight;
    }
    doc.moveDown(0.5);
  }

  doc.moveDown(0.6);
  ensure(60);
  doc.fillColor(colors.text).font('Helvetica-Bold').fontSize(13).text('Recetas', left);
  doc.moveDown(0.4);
  const preparations = new Map<string, ShoppingPdfData['recipes'][number]>();
  for (const recipe of data.recipes) {
    const instructions = recipe.instructions.map((step) => step.trim()).filter(Boolean);
    const key = JSON.stringify([recipe.baseRecipeId ?? recipe.name.trim(), recipe.mealTime, instructions]);
    const previous = preparations.get(key);
    preparations.set(key, previous
      ? { ...previous, name: previous.baseName ?? previous.name, personName: undefined }
      : { ...recipe, name: recipe.baseName ?? recipe.name, instructions });
  }
  for (const mealTime of mealTimes) {
    const recipes = [...preparations.values()].filter((recipe) => recipe.mealTime === mealTime);
    if (!recipes.length) continue;
    ensure(60);
    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(11).text(mealTimeLabel(mealTime), left);
    doc.moveDown(0.3);
    for (const recipe of recipes) {
      ensure(50);
      const title = recipe.personName ? `${recipe.name} · ${recipe.personName}` : recipe.name;
      doc.fillColor(colors.text).font('Helvetica-Bold').fontSize(10.5).text(title, left + 10, doc.y, { width: width - 10 });
      doc.moveDown(0.3);
      const instructions = recipe.instructions.map((instruction) => instruction.trim()).filter(Boolean);
      doc.font('Helvetica').fontSize(10);
      if (!instructions.length) {
        doc.fillColor(colors.muted).text('Sin pasos de preparación registrados.', left + 10, doc.y, { width: width - 10 });
      }
      for (const [index, instruction] of instructions.entries()) {
        const step = `${index + 1}. ${instruction}`;
        const height = doc.heightOfString(step, { width: width - 10 }) + 6;
        ensure(Math.min(height, doc.page.height - doc.page.margins.top - doc.page.margins.bottom));
        doc.fillColor(colors.text).text(step, left + 10, doc.y, { width: width - 10 });
        doc.moveDown(0.3);
      }
      doc.moveDown(0.6);
    }
  }

  const columns = [{ x: left + 22, width: 145 }, { x: left + 171, width: 85 }, { x: left + 260, width: 137 }, { x: left + 401, width: width - 401 }];
  const rank = (group: string) => { const index = groupOrder.indexOf(group); return index === -1 ? groupOrder.length : index; };
  const groups = [...new Set(data.items.map((item) => item.group))].sort((a, b) => rank(a) - rank(b));
  doc.moveDown(0.6);
  ensure(40);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(colors.text).text('Lista', left);
  doc.moveDown(0.3);
  for (const group of groups) {
    ensure(62);
    const headerY = doc.y;
    doc.rect(left, headerY, width, 20).fill(colors.accent);
    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(10).text(groupLabel(group).toUpperCase(), left + 8, headerY + 6, { characterSpacing: 0.6 });
    doc.y = headerY + 22;
    const labelsY = doc.y;
    for (const [index, label] of ['Producto', 'Cantidad', 'Comprar', 'Dónde comprar'].entries()) {
      doc.fillColor(colors.muted).font('Helvetica-Bold').fontSize(8).text(label, columns[index].x, labelsY, { width: columns[index].width });
    }
    doc.y = labelsY + 16;
    for (const item of data.items.filter((entry) => entry.group === group)) {
      const buy = item.purchaseOptions.map((option) => `${amount(option.quantity, option.purchaseUnit)}${option.isApproximate ? ' aprox.' : ''}`).join(' · ');
      const buyText = buy || (item.purchasePending ? 'Empaque por confirmar' : '-');
      const location = item.purchaseLocation ?? 'Supermercado';
      const cells = [item.name, amount(item.quantity, item.unit), buyText, location];
      const rowHeight = Math.max(18, ...cells.map((text, index) => doc.font(index === 2 && buy ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).heightOfString(text, { width: columns[index].width }) + 10));
      ensure(rowHeight);
      const y = doc.y;
      doc.lineWidth(0.8).strokeColor(colors.muted).rect(left + 6, y + 4, 9, 9).stroke();
      doc.fillColor(colors.text).font('Helvetica').fontSize(9).text(item.name, columns[0].x, y + 4, { width: columns[0].width });
      doc.text(amount(item.quantity, item.unit), columns[1].x, y + 4, { width: columns[1].width });
      doc.fillColor(buy ? colors.primary : item.purchasePending ? colors.warn : colors.muted).font(buy ? 'Helvetica-Bold' : 'Helvetica-Oblique').text(buyText, columns[2].x, y + 4, { width: columns[2].width });
      doc.fillColor(colors.muted).font('Helvetica').text(location, columns[3].x, y + 4, { width: columns[3].width });
      doc.moveTo(left, y + rowHeight).lineTo(left + width, y + rowHeight).lineWidth(0.4).strokeColor(colors.line).stroke();
      doc.y = y + rowHeight;
    }
    doc.moveDown(0.6);
  }

  ensure(30);
  doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(colors.muted).text('"aprox." indica una equivalencia aproximada. Las verduras libres sin medida se cuentan como porciones de receta.', left, doc.y, { width });

  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(colors.muted).text(`FoodHelp · Página ${index + 1} de ${range.count}`, left, doc.page.height - 36, { width, align: 'center', lineBreak: false });
    doc.page.margins.bottom = bottomMargin;
  }
  doc.end();
}