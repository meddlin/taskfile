import { describe, expect, it } from "vitest";
import { groupByStatus, subTaskProgress } from "./board";
import type { Task } from "./store";

// Epics, stories and issues share parentId with plain sub-items; only the untyped ones belong in
// a card's checklist, the typed ones are cards of their own.
describe("cards and checklists", () => {
  const task = (id: number, parentId: number | null, type: Task["type"], done = false): Task => ({
    id,
    text: `#${id}`,
    description: "",
    done,
    parentId,
    priority: false,
    status: "backlog",
    type,
    createdAt: "",
  });
  const tasks = [task(1, null, "epic"), task(2, 1, "story"), task(3, 2, "issue"), task(4, 2, null, true), task(5, null, null), task(6, 5, null)];

  it("puts typed children on the board as cards but not plain sub-items", () => {
    expect(groupByStatus(tasks).backlog.map((t) => t.id)).toEqual([1, 2, 3, 5]);
  });

  it("counts only plain sub-items in a card's checklist", () => {
    expect(subTaskProgress(tasks, 1)).toEqual({ done: 0, total: 0 });
    expect(subTaskProgress(tasks, 2)).toEqual({ done: 1, total: 1 });
    expect(subTaskProgress(tasks, 5)).toEqual({ done: 0, total: 1 });
  });
});
