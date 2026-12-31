export interface ColumnWindow {
  start: number;
  // Exclusive.
  end: number;
  above: number;
  below: number;
}

// The slice of a column's cards to draw in `rows` terminal rows, one row per card. When they don't
// all fit, the last row is left for the "more" line and the window centers on the selected card,
// stopping at the ends of the column. It depends only on its arguments, so there is no scroll
// position to correct after a resize or when cards come and go.
export function columnWindow(total: number, selected: number, rows: number): ColumnWindow {
  if (total <= rows) return { start: 0, end: total, above: 0, below: 0 };

  // With a single row, the card matters more than the count.
  const visible = rows > 1 ? rows - 1 : Math.max(rows, 0);
  const start = Math.min(Math.max(selected - Math.floor(visible / 2), 0), total - visible);
  const end = start + visible;
  return { start, end, above: start, below: total - end };
}

// The "more" line under a scrolled column, short enough for a column in an 80-column terminal.
export function moreLabel({ above, below }: Pick<ColumnWindow, "above" | "below">): string {
  return [above > 0 ? `↑${above}` : "", below > 0 ? `↓${below}` : "", "more"].filter(Boolean).join(" ");
}
