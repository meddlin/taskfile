import { describe, expect, it } from "vitest";
import { addTargetList } from "./board";

describe("addTargetList", () => {
  const lists = [{ id: 1 }, { id: 2 }, { id: 3 }];

  it("adds to the filtered list, whatever is picked, so the new card stays in view", () => {
    expect(addTargetList(lists, 2, 3)).toBe(2);
  });

  it("adds to the picked list when the board shows every list", () => {
    expect(addTargetList(lists, undefined, 3)).toBe(3);
  });

  it("falls back to the first list when nothing is picked", () => {
    expect(addTargetList(lists, undefined, undefined)).toBe(1);
  });

  it("ignores a filter or pick naming a list that no longer exists", () => {
    expect(addTargetList(lists, 99, 3)).toBe(3);
    expect(addTargetList(lists, undefined, 99)).toBe(1);
  });
});
