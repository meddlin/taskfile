import { describe, expect, it } from "vitest";
import { columnWindow, moreLabel } from "./columnWindow.js";

describe("columnWindow", () => {
  it("shows every card, with nothing hidden, when they fit exactly", () => {
    expect(columnWindow(5, 4, 5)).toEqual({ start: 0, end: 5, above: 0, below: 0 });
    expect(columnWindow(0, 0, 5)).toEqual({ start: 0, end: 0, above: 0, below: 0 });
  });

  it("gives up one row for the more line, and stops at both ends of the column", () => {
    expect(columnWindow(10, 0, 5)).toEqual({ start: 0, end: 4, above: 0, below: 6 });
    expect(columnWindow(10, 5, 5)).toEqual({ start: 3, end: 7, above: 3, below: 3 });
    expect(columnWindow(10, 9, 5)).toEqual({ start: 6, end: 10, above: 6, below: 0 });
  });

  it("keeps the selected card inside the window at every size", () => {
    for (let rows = 1; rows <= 12; rows++) {
      for (let selected = 0; selected < 10; selected++) {
        const { start, end, above, below } = columnWindow(10, selected, rows);
        expect(start).toBeLessThanOrEqual(selected);
        expect(end).toBeGreaterThan(selected);
        expect(above + (end - start) + below).toBe(10);
        // The cards plus the more line never need more rows than there are (one row has no room for it).
        if (rows > 1) expect(end - start + (above + below > 0 ? 1 : 0)).toBeLessThanOrEqual(rows);
      }
    }
  });

  it("draws nothing when there is no room at all", () => {
    expect(columnWindow(10, 3, 0)).toMatchObject({ above: 3, below: 7 });
  });
});

describe("moreLabel", () => {
  it("names only the directions that have hidden cards", () => {
    expect(moreLabel(columnWindow(10, 0, 5))).toBe("↓6 more");
    expect(moreLabel(columnWindow(10, 5, 5))).toBe("↑3 ↓3 more");
    expect(moreLabel(columnWindow(10, 9, 5))).toBe("↑6 more");
  });
});
