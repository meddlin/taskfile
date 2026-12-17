import { isCard, isChecklistItemOf } from "./hierarchy";
import type { List, Task } from "./store";

// Every task sits in exactly one of these columns; the board is the primary view of the work.
export const TASK_STATUSES = ["backlog", "todo", "in-progress", "done"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "To-do",
  "in-progress": "In progress",
  done: "Done",
};

export function isTaskStatus(value: unknown): value is TaskStatus {
  return TASK_STATUSES.some((status) => status === value);
}

// Parses user input such as "to-do" or "In Progress". Returns undefined for anything unrecognised.
export function parseStatus(input: string): TaskStatus | undefined {
  const normalized = input.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (normalized === "to-do") return "todo";
  if (normalized === "inprogress") return "in-progress";
  return TASK_STATUSES.find((status) => status === normalized);
}

// The column a task belongs in when it has no (valid) stored status, e.g. tasks created before
// every task lived on the board.
export function defaultStatus(done: boolean): TaskStatus {
  return done ? "done" : "backlog";
}

// The list a card added on the board goes into. A board filtered to one list adds there, so the
// new card stays in view; otherwise the list picked beside the add box, or the first list when
// nothing is picked or the picked list no longer exists.
export function addTargetList(lists: Pick<List, "id">[], filter: number | undefined, picked: number | undefined): number {
  const exists = (id: number | undefined): id is number => id !== undefined && lists.some((list) => list.id === id);
  if (exists(filter)) return filter;
  if (exists(picked)) return picked;
  return lists[0]!.id;
}

// Board cards are top-level tasks and typed cards (epics, stories, issues); plain sub-items show up
// as a checklist on their parent's card.
export function groupByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = { backlog: [], todo: [], "in-progress": [], done: [] };
  for (const task of tasks) {
    if (isCard(task)) columns[task.status].push(task);
  }
  return columns;
}

// Done/total count of a card's checklist items, for the "1/3" badge on its card. A story's issues
// are cards of their own, so they don't count here.
export function subTaskProgress(tasks: Task[], parentId: number): { done: number; total: number } {
  const subTasks = tasks.filter((task) => isChecklistItemOf(task, parentId));
  return { done: subTasks.filter((task) => task.done).length, total: subTasks.length };
}

// Next status in board order. With `wrap` (the list view's cycle key) stepping past Done goes
// back to Backlog; without it the task stays in the end column.
export function stepStatus(current: TaskStatus, delta: 1 | -1, wrap: boolean): TaskStatus {
  const count = TASK_STATUSES.length;
  const next = TASK_STATUSES.indexOf(current) + delta;
  if (wrap) return TASK_STATUSES[(next + count) % count]!;
  return TASK_STATUSES[Math.min(Math.max(next, 0), count - 1)]!;
}
