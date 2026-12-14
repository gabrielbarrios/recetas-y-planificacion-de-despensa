// @vitest-environment node
import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  PDF_PAGE,
  createShoppingListPdf,
  layoutShoppingPdf,
  type MeasureText,
  type ShoppingPdfInput,
} from './shopping-pdf';
import type { LocalShoppingItem } from '@/data';
import {
  shoppingPdfFileName,
  shoppingSections,
  type ShoppingRow,
  type ShoppingSection,
} from './shopping-text';

const row = (amount: string, ingredient: string, recipeNames: string[] = []): ShoppingRow => ({
  uid: `${amount}-${ingredient}`,
  text: { amount, ingredient, full: `${amount} ${ingredient}` },
  checked: false,
  recipeNames,
  isManual: false,
  item: {} as never,
});

const section = (title: string, rows: ShoppingRow[], isUnassigned = false): ShoppingSection => ({
  key: isUnassigned ? 'unassigned' : title,
  title,
  isUnassigned,
  rows,
});

const input = (sections: ShoppingSection[], planName = 'Semana de piña'): ShoppingPdfInput => ({
  planName,
  startDate: '2026-12-07',
  endDate: '2026-12-13',
  sections,
  generatedOn: '2026-12-07',
});

const many = (count: number, title = 'Súper') =>
  section(
    title,
    Array.from({ length: count }, (_, index) => row(`${index + 1} kg`, `de producto ${index + 1}`)),
  );

/** Every character half as wide as its size: enough to exercise the layout. */
const measure: MeasureText = (text, size) => text.length * size * 0.5;

// WinAnsi is Latin-1 except for 0x80–0x9F. Decoded by hand because some Node
// versions read `windows-1252` as plain Latin-1.
const WIN_ANSI_EXTRAS: Record<number, string> = {
  0x85: '…',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x96: '–',
  0x97: '—',
};
const winAnsi = (codes: readonly number[]): string =>
  codes.map((code) => WIN_ANSI_EXTRAS[code] ?? String.fromCharCode(code)).join('');

/** The text each page writes, in drawing order, decoded from its content stream. */
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((page) => {
    const contents = page.node.lookup(PDFName.of('Contents'));
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((ref) => pdf.context.lookup(ref))
        : [contents];
    return streams
      .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
      .map((stream) => {
        const operators = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
        return [...operators.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)]
          .map((match) => {
            const hex = match[1] ?? '';
            const codes = hex.match(/../g)?.map((pair) => parseInt(pair, 16)) ?? [];
            return winAnsi(codes);
          })
          .join('\n');
      })
      .join('\n');
  });
}

describe('layoutShoppingPdf', () => {
  it('puts the plan name, the dates, each store, a box per product and the footer on one page', () => {
    const pages = layoutShoppingPdf(
      input([
        section('Mercado', [
          row('2 kg', 'de pollo', ['Tacos', 'Sopa']),
          row('3 piezas', 'de limón'),
        ]),
        section('Sin asignar', [row('1 pizca', 'de sal')], true),
      ]),
      measure,
    );

    expect(pages).toHaveLength(1);
    const [page] = pages;
    const texts = page!.texts.map((text) => text.text);
    expect(texts).toEqual([
      'Semana de piña',
      'Lista de compras · Dic 7, 2026 – Dic 13, 2026',
      'Mercado',
      '2 kg',
      'de pollo',
      'Para: Tacos, Sopa',
      '3 piezas',
      'de limón',
      'Sin asignar',
      '1 pizca',
      'de sal',
      'Despensa · generado el 7 dic 2026',
      'Página 1 de 1',
    ]);
    expect(page!.boxes).toHaveLength(3);
    // The amount is bold and the ingredient is not.
    expect(page!.texts.find((text) => text.text === '2 kg')?.bold).toBe(true);
    expect(page!.texts.find((text) => text.text === 'de pollo')?.bold).toBe(false);
  });

  it('fills the left column, then the right one, then a new page', () => {
    const pages = layoutShoppingPdf(input([many(150)]), measure);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flatMap((page) => page.boxes)).toHaveLength(150);
    const columns = new Set(pages[0]!.boxes.map((box) => box.x));
    expect(columns.size).toBe(2);
    pages.forEach((page, index) => {
      expect(page.texts.map((text) => text.text)).toContain(
        `Página ${index + 1} de ${pages.length}`,
      );
    });
    // The header is on the first page only.
    expect(pages[1]!.texts.map((text) => text.text)).not.toContain('Semana de piña');
  });

  it('keeps everything inside the margins and above the footer', () => {
    const long = 'de chile poblano asado, desvenado y cortado en rajas muy delgadas para rellenar';
    const pages = layoutShoppingPdf(
      input([
        section(
          'Mercado de la colonia',
          Array.from({ length: 90 }, (_, index) => row(`${index + 1} piezas`, long, ['Rajas'])),
        ),
      ]),
      measure,
    );

    for (const page of pages) {
      const footers = page.texts.filter((text) => text.y === PDF_PAGE.margin);
      expect(footers).toHaveLength(2);
      for (const text of page.texts) {
        expect(text.x).toBeGreaterThanOrEqual(PDF_PAGE.margin);
        expect(text.x + measure(text.text, text.size, text.bold)).toBeLessThanOrEqual(
          PDF_PAGE.width - PDF_PAGE.margin + 0.01,
        );
        expect(text.y).toBeLessThanOrEqual(PDF_PAGE.height - PDF_PAGE.margin);
        if (!footers.includes(text)) expect(text.y).toBeGreaterThan(PDF_PAGE.margin + 8);
      }
      for (const box of page.boxes) {
        expect(box.y).toBeGreaterThan(PDF_PAGE.margin + 8);
        expect(box.y + box.size).toBeLessThanOrEqual(PDF_PAGE.height - PDF_PAGE.margin);
      }
    }
  });

  it('never leaves a store title alone at the bottom of a column', () => {
    // Enough products for the second store to start near the end of a column.
    for (let count = 30; count < 50; count += 1) {
      const pages = layoutShoppingPdf(
        input([many(count), section('Mercado', [row('9 manojos', 'de cilantro')])]),
        measure,
      );
      const page = pages.find((candidate) =>
        candidate.texts.some((text) => text.text === 'Mercado'),
      )!;
      const title = page.texts.find((text) => text.text === 'Mercado')!;
      const first = page.texts.find((text) => text.text === '9 manojos')!;
      // Same column: the product starts right of its box, under the title.
      expect(first).toBeDefined();
      expect(first.x - title.x).toBeGreaterThan(0);
      expect(first.x - title.x).toBeLessThan(25);
    }
  });

  it('leaves out what the user already has and prints products added by hand without origin', () => {
    const product = (
      ingredientName: string,
      overrides: Partial<LocalShoppingItem> = {},
    ): LocalShoppingItem =>
      ({
        uid: ingredientName,
        listUid: 'list',
        ingredientUid: `ing-${ingredientName}`,
        ingredientName,
        quantity: { num: 1, den: 1 },
        unitUid: 'unit-pieza',
        unitName: 'pieza',
        storeUid: null,
        storeName: null,
        origin: 'recipes',
        excluded: false,
        sources: [
          {
            recipeUid: 'r',
            recipeName: 'Omelette',
            date: '2026-12-07',
            mealType: 'comida',
            quantityText: '1',
            unitName: 'pieza',
          },
        ],
        checked: false,
        checkedAt: null,
        sortOrder: 0,
        syncState: 'synced',
        ...overrides,
      }) as LocalShoppingItem;
    const sections = shoppingSections([
      product('Huevo', { sortOrder: 0 }),
      product('Aceite', { sortOrder: 1, excluded: true }),
      product('Pimienta', { sortOrder: 2, origin: 'manual', sources: [] }),
    ]);

    const texts = layoutShoppingPdf(input(sections), measure).flatMap((page) =>
      page.texts.map((text) => text.text),
    );

    expect(texts).toContain('de huevo');
    expect(texts).toContain('Para: Omelette');
    expect(texts).toContain('de pimienta');
    expect(texts.filter((text) => text.includes('aceite'))).toEqual([]);
    // Only the one from the recipes says where it comes from.
    expect(texts.filter((text) => text.startsWith('Para:'))).toHaveLength(1);
  });

  it('a list without products says so', () => {
    const pages = layoutShoppingPdf(input([]), measure);

    expect(pages).toHaveLength(1);
    expect(pages[0]!.boxes).toEqual([]);
    expect(pages[0]!.texts.map((text) => text.text)).toContain(
      'Este plan no tiene ingredientes que comprar.',
    );
  });
});

describe('createShoppingListPdf', () => {
  it('makes a valid letter-size PDF with the name of the plan and real text, accents included', async () => {
    const bytes = await createShoppingListPdf(
      input([
        section('Súper', [row('740 ml', 'de leche', ['Arroz con leche'])]),
        section('Verdulería «La Ñora»', [row('1/2 taza', 'de piñón'), row('2', 'jalapeños')]),
        section('Sin asignar', [row('1 pizca', 'de sal')], true),
      ]),
    );

    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Semana de piña');
    expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });

    const [text] = await pageTexts(bytes);
    for (const expected of [
      'Semana de piña',
      'Lista de compras · Dic 7, 2026 – Dic 13, 2026',
      'Súper',
      '740 ml',
      'de leche',
      'Para: Arroz con leche',
      'Verdulería «La Ñora»',
      '1/2 taza',
      'de piñón',
      'jalapeños',
      'Sin asignar',
      'de sal',
      'Despensa · generado el 7 dic 2026',
      'Página 1 de 1',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('paginates a long list and numbers the pages', async () => {
    const bytes = await createShoppingListPdf(input([many(200), many(40, 'Mercado')]));

    const texts = await pageTexts(bytes);
    expect(texts.length).toBeGreaterThan(1);
    texts.forEach((text, index) => {
      expect(text).toContain(`Página ${index + 1} de ${texts.length}`);
    });
    const all = texts.join('\n');
    expect(all).toContain('de producto 200');
    expect(all).toContain('Mercado');
  });

  it('writes "?" for characters the standard fonts lack instead of failing', async () => {
    const bytes = await createShoppingListPdf(
      input([section('Tienda 🛒', [row('1 kg', 'de 豆腐')])], 'Plan ✨'),
    );

    const [text] = await pageTexts(bytes);
    expect(text).toContain('Tienda ?');
    expect(text).toContain('de ??');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Plan ?');
  });
});

describe('shoppingPdfFileName', () => {
  it('names the file after the plan, without accents or spaces', () => {
    expect(shoppingPdfFileName('Semana del 7 dic 2026')).toBe(
      'lista-de-compras-semana-del-7-dic-2026.pdf',
    );
    expect(shoppingPdfFileName('¡Piñata & Año Nuevo!')).toBe(
      'lista-de-compras-pinata-ano-nuevo.pdf',
    );
    expect(shoppingPdfFileName('✨')).toBe('lista-de-compras.pdf');
  });
});
