import type { Task } from "./store";

// Work-item types for board cards: an epic groups stories, a story groups issues. Plain tasks
// (and their checklist sub-items) have no type.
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
