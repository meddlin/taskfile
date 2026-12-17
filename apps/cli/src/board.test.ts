import { describe, expect, it } from "vitest";
import { groupByStatus, parseStatus, stepStatus, subTaskProgress } from "./board.js";
import type { Task } from "./store.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    text: "task",
    description: "",
    done: false,
    parentId: null,
    priority: false,
    listId: 1,
    status: "backlog",
    type: null,
    createdAt: "",
    ...overrides,
  };
}

describe("parseStatus", () => {
  it("accepts the spellings people actually type", () => {
    expect(parseStatus("backlog")).toBe("backlog");
    expect(parseStatus("to-do")).toBe("todo");
    expect(parseStatus("TODO")).toBe("todo");
    expect(parseStatus("In Progress")).toBe("in-progress");
    expect(parseStatus("in_progress")).toBe("in-progress");
    expect(parseStatus("done")).toBe("done");
  });

  it("rejects unknown input, including the old off-board 'none'", () => {
    expect(parseStatus("blocked")).toBeUndefined();
    expect(parseStatus("none")).toBeUndefined();
  });
});

describe("groupByStatus", () => {
  it("buckets top-level tasks by status and leaves sub-items to their parent's card", () => {
    const columns = groupByStatus([
      makeTask({ id: 1, status: "backlog" }),
      makeTask({ id: 2, status: "todo", parentId: 1 }),
      makeTask({ id: 3, status: "done" }),
      makeTask({ id: 4, status: "backlog" }),
    ]);

    expect(columns.backlog.map((t) => t.id)).toEqual([1, 4]);
    expect(columns.done.map((t) => t.id)).toEqual([3]);
    expect(columns.todo).toEqual([]);
    expect(columns["in-progress"]).toEqual([]);
  });
});

describe("subTaskProgress", () => {
  it("counts only the given parent's sub-items", () => {
    const tasks = [
      makeTask({ id: 1 }),
      makeTask({ id: 2, parentId: 1, done: true }),
      makeTask({ id: 3, parentId: 1 }),
      makeTask({ id: 4, parentId: 9, done: true }),
    ];
    expect(subTaskProgress(tasks, 1)).toEqual({ done: 1, total: 2 });
    expect(subTaskProgress(tasks, 4)).toEqual({ done: 0, total: 0 });
  });
});

describe("stepStatus", () => {
  it("moves along the board and stops at the ends when not wrapping", () => {
    expect(stepStatus("backlog", 1, false)).toBe("todo");
    expect(stepStatus("done", 1, false)).toBe("done");
    expect(stepStatus("backlog", -1, false)).toBe("backlog");
  });

  it("cycles from done back to backlog when wrapping", () => {
    expect(stepStatus("done", 1, true)).toBe("backlog");
    expect(stepStatus("backlog", -1, true)).toBe("done");
  });
});
