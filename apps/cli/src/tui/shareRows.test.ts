import { describe, expect, it } from "vitest";
import { shareRows } from "./shareRows.js";

describe("shareRows", () => {
  it("gives every section what it wants when there is room", () => {
    expect(shareRows(20, [3, 0, 5])).toEqual([3, 0, 5]);
  });

  it("lets long sections split what the short ones leave, using every row", () => {
    expect(shareRows(12, [30, 5, 1])).toEqual([6, 5, 1]);
    expect(shareRows(12, [30, 30, 1])).toEqual([6, 5, 1]);
  });

  it("serves the first section first when rows run out", () => {
    expect(shareRows(1, [30, 5, 1])).toEqual([1, 0, 0]);
    expect(shareRows(-2, [30, 5, 1])).toEqual([0, 0, 0]);
  });
});
