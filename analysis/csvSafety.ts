/**
 * CSV Formula Injection (Spreadsheet Injection) defense & RFC 4180 serialization.
 * Prefixes any cell starting with =, +, -, @, tab, or carriage return (including after
 * leading whitespace) with a leading apostrophe (') so Excel, Google Sheets, and Calc
 * always treat exported values as inert text.
 */

const FORMULA_START_REGEX = /^[ \t]*[=+\-@]|^[\t\r]/;

export function neutralizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (text.length === 0) return '';

  // Neutralize leading formula trigger characters (including after leading spaces/tabs)
  if (FORMULA_START_REGEX.test(text)) {
    text = `'${text}`;
  }

  // Defense-in-depth: also neutralize formula triggers immediately following embedded newlines
  text = text.replace(/(\r?\n)([ \t]*[=+\-@])/g, "$1'$2");
  return text;
}

export function escapeCsvCell(value: unknown): string {
  const safe = neutralizeCsvCell(value);
  if (/[",\r\n]/.test(safe) || safe.startsWith("'")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildSafeCsv(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>
): string {
  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
