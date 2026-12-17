import { describe, expect, it } from "vitest";
import { sortTaskTree, taskDepths } from "./hierarchy";
import type { Task } from "./store";

function task(id: number, parentId: number | null = null, priority = false): Task {
  return { id, text: `#${id}`, description: "", done: false, parentId, priority, listId: 1, status: "backlog", type: null, createdAt: "" };
}

describe("sortTaskTree", () => {
  it("puts priority siblings first at every level, keeping children under their parent", () => {
    const tasks = [task(1), task(2, null, true), task(3, 1), task(4, 1, true), task(5, 4), task(6, 2)];
    expect(sortTaskTree(tasks).map((t) => t.id)).toEqual([2, 6, 1, 4, 5, 3]);
  });

  it("treats a task whose parent isn't in the set as top level", () => {
    // A story's epic can live in another list; the story still shows up in its own list.
    expect(sortTaskTree([task(5, 99), task(2)]).map((t) => t.id)).toEqual([2, 5]);
  });
});

describe("taskDepths", () => {
  it("counts levels below the nearest top-level task in the set", () => {
    const depths = taskDepths([task(1), task(2, 1), task(3, 2), task(4, 99)]);
    expect([...depths]).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 0],
    ]);
  });
});
