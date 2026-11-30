/** RFC 4180 field quoting plus spreadsheet formula neutralisation for text fields. */
export function csvCell(value: string, text = true): string {
  const safe = text && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[,"\r\n]|^ | $/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const csvLine = (cells: Array<{ value: string; text?: boolean }>) =>
  cells.map((cell) => csvCell(cell.value, cell.text !== false)).join(',') + '\r\n';
