import type { Task } from "./store.js";

// Work-item types for board cards: an epic groups stories, a story groups issues. Plain tasks
// (and their checklist sub-items) have no type. Mirrors apps/web/src/server/hierarchy.ts, since
// both apps open the same database.
export const TASK_TYPES = ["epic", "story", "issue"] as const;

export type TaskType = (typeof TASK_TYPES)[number];

export const TYPE_LABELS: Record<TaskType, string> = {
  epic: "Epic",
  story: "Story",
  issue: "Issue",
};

// The type a card's parent must have; epics sit at the top and have none.
export const PARENT_TYPE: Record<TaskType, TaskType | null> = {
  epic: null,
  story: "epic",
  issue: "story",
};

export function isTaskType(value: unknown): value is TaskType {
  return TASK_TYPES.some((type) => type === value);
}

// Board cards are top-level tasks plus every typed task (a story under an epic is still a card).
// Untyped children are checklist items shown on their parent's card instead.
export function isCard(task: Pick<Task, "parentId" | "type">): boolean {
  return task.parentId === null || task.type !== null;
}

export function isChecklistItemOf(task: Pick<Task, "parentId" | "type">, parentId: number): boolean {
  return task.parentId === parentId && task.type === null;
}

// Orders tasks so each one is followed by its children (depth first), siblings sorted priority
// first, then oldest first. A task whose parent isn't in the set is treated as a top-level one.
export function sortTaskTree(tasks: Task[]): Task[] {
  const ids = new Set(tasks.map((task) => task.id));
  const children = new Map<number | null, Task[]>();
  for (const task of tasks) {
    const key = task.parentId !== null && ids.has(task.parentId) ? task.parentId : null;
    children.set(key, [...(children.get(key) ?? []), task]);
  }
  const ordered: Task[] = [];
  const visit = (parentId: number | null): void => {
    const siblings = (children.get(parentId) ?? []).sort((a, b) => Number(b.priority) - Number(a.priority) || a.id - b.id);
    for (const task of siblings) {
      ordered.push(task);
      visit(task.id);
    }
  };
  visit(null);
  return ordered;
}

// How deep each task sits below a top-level task in the same set (0 = top level).
export function taskDepths(tasks: Task[]): Map<number, number> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const depths = new Map<number, number>();
  for (const task of tasks) {
    let depth = 0;
    let parent = task.parentId === null ? undefined : byId.get(task.parentId);
    while (parent && depth < tasks.length) {
      depth++;
      parent = parent.parentId === null ? undefined : byId.get(parent.parentId);
    }
    depths.set(task.id, depth);
  }
  return depths;
}

// CLI output: "EPIC Launch v2"; plain tasks print their text alone.
export function labelTask(task: Task): string {
  return task.type ? `${task.type.toUpperCase()} ${task.text}` : task.text;
}
