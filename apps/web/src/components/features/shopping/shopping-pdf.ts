import type { PDFFont } from 'pdf-lib';
import {
  generatedText,
  planDatesText,
  type ShoppingRow,
  type ShoppingSection,
} from './shopping-text';

/**
 * The shopping list as a PDF made on the device (ARCHITECTURE D-12,
 * DESIGN_SYSTEM §6.5): letter page, black on white, two columns, an empty
 * box in front of every product. Real text, no pictures.
 *
 * Two steps. `layoutShoppingPdf` decides what goes where (pure; it only
 * needs to know how wide a text is) and `createShoppingListPdf` draws that
 * with pdf-lib, which is loaded on demand so it stays out of the first load.
 */

export interface ShoppingPdfInput {
  planName: string;
  startDate: string;
  endDate: string;
  sections: readonly ShoppingSection[];
  /** Local date the file is made on, `YYYY-MM-DD`. */
  generatedOn: string;
}

// Points. Letter is 612 × 792 (DESIGN_SYSTEM §6.5).
export const PDF_PAGE = { width: 612, height: 792, margin: 43 } as const;
const COLUMN_GAP = 28; // 10 mm
const COLUMN_WIDTH = (PDF_PAGE.width - PDF_PAGE.margin * 2 - COLUMN_GAP) / 2;
const FOOTER_SPACE = 22;

const SIZE = { title: 18, dates: 11, store: 13, item: 11, origin: 8.5, footer: 8 } as const;
const LEADING = { title: 22, dates: 16, store: 17, item: 16, origin: 11 } as const;
const BOX = 11; // 4 mm
const BOX_GAP = 8.5; // 3 mm
const ITEM_GAP = 6;
const GROUP_GAP = 12;
const TEXT_WIDTH = COLUMN_WIDTH - BOX - BOX_GAP;

const BLACK = '#000000';
const SECONDARY = '#444444';

export interface PdfText {
  text: string;
  /** Left edge and baseline, from the bottom-left corner of the page. */
  x: number;
  y: number;
  size: number;
  bold: boolean;
  color: string;
}

export interface PdfRule {
  x1: number;
  x2: number;
  y: number;
  thickness: number;
}

export interface PdfBox {
  /** Bottom-left corner. */
  x: number;
  y: number;
  size: number;
}

export interface PdfPageLayout {
  texts: PdfText[];
  rules: PdfRule[];
  boxes: PdfBox[];
}

/** Width of `text` at `size` points in the regular or the bold face. */
export type MeasureText = (text: string, size: number, bold: boolean) => number;

interface Word {
  text: string;
  bold: boolean;
}

interface Line {
  words: Word[];
}

/** Greedy wrap of words in two faces; a word wider than the line is cut. */
function wrap(words: readonly Word[], size: number, width: number, measure: MeasureText): Line[] {
  const space = measure(' ', size, false);
  const lines: Line[] = [];
  let current: Word[] = [];
  let used = 0;

  const push = (word: Word) => {
    const wordWidth = measure(word.text, size, word.bold);
    const needed = current.length === 0 ? wordWidth : used + space + wordWidth;
    if (needed <= width || current.length === 0) {
      current.push(word);
      used = needed;
      return;
    }
    lines.push({ words: current });
    current = [word];
    used = wordWidth;
  };

  for (const word of words) {
    let rest = word.text;
    // Cut what does not fit even on a line of its own.
    while (measure(rest, size, word.bold) > width && rest.length > 1) {
      let end = rest.length - 1;
      while (end > 1 && measure(rest.slice(0, end), size, word.bold) > width) end -= 1;
      if (current.length > 0) {
        lines.push({ words: current });
        current = [];
        used = 0;
      }
      lines.push({ words: [{ text: rest.slice(0, end), bold: word.bold }] });
      rest = rest.slice(end);
    }
    push({ text: rest, bold: word.bold });
  }
  if (current.length > 0) lines.push({ words: current });
  return lines;
}

const words = (text: string, bold: boolean): Word[] =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => ({ text: part, bold }));

interface Block {
  height: number;
  /** Draws the block with its top edge at `top` and its left edge at `left`. */
  draw: (page: PdfPageLayout, left: number, top: number) => void;
}

function drawLines(
  page: PdfPageLayout,
  lines: readonly Line[],
  left: number,
  top: number,
  size: number,
  leading: number,
  color: string,
  measure: MeasureText,
): void {
  const space = measure(' ', size, false);
  lines.forEach((line, index) => {
    // Baseline: the line box minus what hangs below the letters.
    const y = top - index * leading - size;
    let x = left;
    // Consecutive words of one face travel as one piece of text.
    let run: Word | null = null;
    let runX = x;
    const flush = () => {
      if (run) page.texts.push({ text: run.text, x: runX, y, size, bold: run.bold, color });
      run = null;
    };
    for (const word of line.words) {
      if (run && run.bold === word.bold) {
        run = { text: `${run.text} ${word.text}`, bold: run.bold };
      } else {
        flush();
        run = word;
        runX = x;
      }
      x += measure(word.text, size, word.bold) + space;
    }
    flush();
  });
}

function itemBlock(row: ShoppingRow, measure: MeasureText): Block {
  const main = wrap(
    [...words(row.text.amount, true), ...words(row.text.ingredient, false)],
    SIZE.item,
    TEXT_WIDTH,
    measure,
  );
  const origin =
    row.recipeNames.length > 0
      ? wrap(words(`Para: ${row.recipeNames.join(', ')}`, false), SIZE.origin, TEXT_WIDTH, measure)
      : [];
  const height = main.length * LEADING.item + origin.length * LEADING.origin;
  return {
    height,
    draw(page, left, top) {
      // The box sits on the first line of the text.
      page.boxes.push({ x: left, y: top - SIZE.item - 1, size: BOX });
      const textLeft = left + BOX + BOX_GAP;
      drawLines(page, main, textLeft, top, SIZE.item, LEADING.item, BLACK, measure);
      drawLines(
        page,
        origin,
        textLeft,
        top - main.length * LEADING.item,
        SIZE.origin,
        LEADING.origin,
        SECONDARY,
        measure,
      );
    },
  };
}

function storeBlock(title: string, measure: MeasureText): Block {
  const lines = wrap(words(title, true), SIZE.store, COLUMN_WIDTH, measure);
  const height = lines.length * LEADING.store + 8;
  return {
    height,
    draw(page, left, top) {
      drawLines(page, lines, left, top, SIZE.store, LEADING.store, BLACK, measure);
      page.rules.push({
        x1: left,
        x2: left + COLUMN_WIDTH,
        y: top - lines.length * LEADING.store - 1,
        thickness: 0.5,
      });
    },
  };
}

/**
 * Places the list on as many pages as it needs. Columns fill top to bottom,
 * left then right; a product is never split between columns or pages, and a
 * store title never stays alone at the bottom of a column. The header is on
 * the first page only; the footer («Página 1 de 2») on all of them.
 */
export function layoutShoppingPdf(input: ShoppingPdfInput, measure: MeasureText): PdfPageLayout[] {
  const { width, height, margin } = PDF_PAGE;
  const contentWidth = width - margin * 2;
  const bottom = margin + FOOTER_SPACE;
  const pages: PdfPageLayout[] = [{ texts: [], rules: [], boxes: [] }];
  const first = pages[0] as PdfPageLayout;

  // Header.
  let top = height - margin;
  const title = wrap(words(input.planName, true), SIZE.title, contentWidth, measure);
  drawLines(first, title, margin, top, SIZE.title, LEADING.title, BLACK, measure);
  top -= title.length * LEADING.title + 2;
  first.texts.push({
    text: `Lista de compras · ${planDatesText(input.startDate, input.endDate)}`,
    x: margin,
    y: top - SIZE.dates,
    size: SIZE.dates,
    bold: false,
    color: BLACK,
  });
  top -= LEADING.dates + 4;
  first.rules.push({ x1: margin, x2: width - margin, y: top, thickness: 0.75 });
  top -= 12;

  // Body.
  let columnTop = top;
  let column = 0;
  let y = columnTop;
  const page = () => pages.at(-1) as PdfPageLayout;
  const left = () => margin + column * (COLUMN_WIDTH + COLUMN_GAP);
  const nextColumn = () => {
    if (column === 0) {
      column = 1;
    } else {
      pages.push({ texts: [], rules: [], boxes: [] });
      column = 0;
      columnTop = height - margin;
    }
    y = columnTop;
  };
  const place = (block: Block, keepWith = 0) => {
    // Something taller than a whole column is drawn anyway rather than looping.
    if (y - block.height - keepWith < bottom && y < columnTop) nextColumn();
    block.draw(page(), left(), y);
    y -= block.height;
  };

  const sections = input.sections.filter((section) => section.rows.length > 0);
  if (sections.length === 0) {
    first.texts.push({
      text: 'Este plan no tiene ingredientes que comprar.',
      x: margin,
      y: y - SIZE.item,
      size: SIZE.item,
      bold: false,
      color: BLACK,
    });
  }
  for (const section of sections) {
    const blocks = section.rows.map((row) => itemBlock(row, measure));
    const header = storeBlock(section.title, measure);
    if (y < columnTop) y -= GROUP_GAP;
    place(header, (blocks[0]?.height ?? 0) + ITEM_GAP);
    blocks.forEach((block) => {
      place(block);
      y -= ITEM_GAP;
    });
  }

  // Footer.
  const generated = generatedText(input.generatedOn);
  pages.forEach((target, index) => {
    const pageText = `Página ${index + 1} de ${pages.length}`;
    target.texts.push({
      text: generated,
      x: margin,
      y: margin,
      size: SIZE.footer,
      bold: false,
      color: SECONDARY,
    });
    target.texts.push({
      text: pageText,
      x: width - margin - measure(pageText, SIZE.footer, false),
      y: margin,
      size: SIZE.footer,
      bold: false,
      color: SECONDARY,
    });
  });
  return pages;
}

/**
 * Text the standard PDF fonts can write. They cover Spanish (accents, ñ, ü,
 * ¿ ¡ « ») but not every character a person may type in a name: anything
 * else becomes "?" instead of making the whole file fail.
 */
function encodable(font: PDFFont): (text: string) => string {
  const known = new Set(font.getCharacterSet());
  return (text) =>
    [...text.normalize('NFC').replace(/\s+/g, ' ')]
      .map((char) => (known.has(char.codePointAt(0) ?? 0) ? char : '?'))
      .join('');
}

function cleanSections(
  sections: readonly ShoppingSection[],
  clean: (text: string) => string,
): ShoppingSection[] {
  return sections.map((section) => ({
    ...section,
    title: clean(section.title),
    rows: section.rows.map((row) => ({
      ...row,
      text: {
        amount: clean(row.text.amount),
        ingredient: clean(row.text.ingredient),
        full: clean(row.text.full),
      },
      recipeNames: row.recipeNames.map(clean),
    })),
  }));
}

const channel = (hex: string, at: number): number => parseInt(hex.slice(at, at + 2), 16) / 255;

/**
 * Makes the PDF: plan name, dates and, store by store, an empty box, the
 * amount, the unit and the ingredient of every product (bought or not: the
 * boxes are for ticking by hand). Works offline; nothing leaves the device.
 */
export async function createShoppingListPdf(input: ShoppingPdfInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  // Standard fonts: nothing to download or embed, so it works offline.
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const clean = encodable(regular);
  const measure: MeasureText = (text, size, isBold) =>
    (isBold ? bold : regular).widthOfTextAtSize(text, size);

  const planName = clean(input.planName).trim() || 'Lista de compras';
  const pages = layoutShoppingPdf(
    { ...input, planName, sections: cleanSections(input.sections, clean) },
    measure,
  );

  pdf.setTitle(planName, { showInWindowTitleBar: true });
  pdf.setSubject('Lista de compras');
  pdf.setLanguage('es-MX');
  pdf.setCreator('Despensa');
  pdf.setProducer('Despensa');
  const [year, month, day] = input.generatedOn.split('-').map(Number);
  const madeOn = new Date(Date.UTC(year ?? 2000, (month ?? 1) - 1, day ?? 1, 12));
  pdf.setCreationDate(madeOn);
  pdf.setModificationDate(madeOn);

  const color = (hex: string) => rgb(channel(hex, 1), channel(hex, 3), channel(hex, 5));
  for (const layout of pages) {
    const page = pdf.addPage([PDF_PAGE.width, PDF_PAGE.height]);
    for (const rule of layout.rules) {
      page.drawLine({
        start: { x: rule.x1, y: rule.y },
        end: { x: rule.x2, y: rule.y },
        thickness: rule.thickness,
        color: color(BLACK),
      });
    }
    for (const box of layout.boxes) {
      page.drawRectangle({
        x: box.x,
        y: box.y,
        width: box.size,
        height: box.size,
        borderWidth: 0.75,
        borderColor: color(BLACK),
      });
    }
    for (const text of layout.texts) {
      page.drawText(text.text, {
        x: text.x,
        y: text.y,
        size: text.size,
        font: text.bold ? bold : regular,
        color: color(text.color),
      });
    }
  }
  return pdf.save();
}

/** Hands a file made on the device to the browser as a download. */
export function downloadFile(bytes: Uint8Array, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  // After the click has been handled.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
