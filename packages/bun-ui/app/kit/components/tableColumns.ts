/**
 * The kit Table's column labelling: what its card mode and column
 * priorities read from each body cell (the base styles' "Column
 * priorities" and "Card mode").
 */

/** Marks a `data-label` this module wrote, so a renamed header updates it. */
const FROM_HEADER = "data-label-from-header";

/**
 * Copies each header cell's text (as `data-label`, the card mode's label)
 * and its `data-priority` (the column hiding by width) onto the cells of
 * its column. A header cell spanning columns counts for each; a body cell's
 * own `data-label` or `data-priority` is kept. The header row read is the
 * last of `<thead>`.
 */
export function labelColumns(table: HTMLTableElement): void {
  // Selectors rather than `tHead.rows` and `cells`, which not every DOM
  // (happy-dom, in the tests) keeps.
  const heads = table.querySelectorAll(":scope > thead > tr");
  const head = heads[heads.length - 1];
  if (head === undefined) return;
  const cellsOf = (row: Element) =>
    row.querySelectorAll<HTMLTableCellElement>(":scope > th, :scope > td");
  const span = (cell: HTMLTableCellElement) =>
    Math.max(1, Number(cell.getAttribute("colspan") ?? 1) || 1);
  const columns: { label: string; priority: string | null }[] = [];
  for (const cell of cellsOf(head)) {
    const column = {
      label: cell.getAttribute("data-label") ?? cell.textContent.trim(),
      priority: cell.getAttribute("data-priority"),
    };
    for (let at = 0; at < span(cell); at++) columns.push(column);
  }
  for (const row of table.querySelectorAll(":scope > tbody > tr")) {
    let index = 0;
    for (const cell of cellsOf(row)) {
      const column = columns[index];
      index += span(cell);
      if (column === undefined) continue;
      if (!cell.hasAttribute("data-label") || cell.hasAttribute(FROM_HEADER)) {
        cell.setAttribute("data-label", column.label);
        cell.setAttribute(FROM_HEADER, "");
      }
      if (column.priority !== null && !cell.hasAttribute("data-priority")) {
        cell.setAttribute("data-priority", column.priority);
      }
    }
  }
}
