import { DatabaseSync } from "node:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { defaultStatus, isTaskStatus, TASK_STATUSES, type TaskStatus } from "./board";
import { PARENT_TYPE, isTaskType, sortTaskTree, type TaskType } from "./hierarchy";

export interface Task {
  id: number;
  // The task's title. The column predates descriptions, so it keeps its original name.
  text: string;
  description: string;
  done: boolean;
  parentId: number | null;
  priority: boolean;
  listId: number;
  status: TaskStatus;
  // Epic, story or issue for typed cards; null for plain tasks.
  type: TaskType | null;
  createdAt: string;
}

export interface NewCard {
  text: string;
  type: TaskType;
  // An epic for a story, a story for an issue; null for none. The card joins its parent's list.
  parentId: number | null;
  // Used when there is no parent.
  listId: number;
  status: TaskStatus;
}

export interface List {
  id: number;
  name: string;
  createdAt: string;
}

interface TaskRow {
  id: number;
  text: string;
  description: string | null;
  done: number;
  parentId: number | null;
  priority: number;
  listId: number;
  status: string | null;
  type: string | null;
  createdAt: string;
}

export type MutationResult<T> = { status: "ok"; value: T } | { status: "not-found" } | { status: "blocked"; reason: string };

const TASK_COLUMNS = "id, text, description, done, parentId, priority, listId, status, type, createdAt";

function rowToTask(row: TaskRow): Task {
  return {
    ...row,
    description: row.description ?? "",
    done: !!row.done,
    priority: !!row.priority,
    status: TASK_STATUSES.find((status) => status === row.status) ?? defaultStatus(!!row.done),
    type: isTaskType(row.type) ? row.type : null,
  };
}

// Same tables as the CLI's store (apps/cli/src/store.ts), so both apps can open the same database
// file. The CLI also keeps snapshot tables; the web app doesn't use them and leaves them alone.
function ensureSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      createdAt TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      parentId INTEGER REFERENCES tasks(id),
      priority INTEGER NOT NULL DEFAULT 0,
      listId INTEGER REFERENCES lists(id),
      status TEXT,
      description TEXT NOT NULL DEFAULT '',
      type TEXT
    )
  `);

  // Databases created before the board or descriptions existed (or by an older build) lack these.
  const columns = db.prepare("PRAGMA table_info(tasks)").all() as unknown as { name: string }[];
  if (!columns.some((column) => column.name === "status")) {
    db.exec("ALTER TABLE tasks ADD COLUMN status TEXT");
  }
  if (!columns.some((column) => column.name === "description")) {
    db.exec("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  // Card types (epic, story, issue); null for plain tasks.
  if (!columns.some((column) => column.name === "type")) {
    db.exec("ALTER TABLE tasks ADD COLUMN type TEXT");
  }

  // Every task lives on the board: give older tasks the column matching their checkbox.
  db.exec(
    `UPDATE tasks SET status = CASE WHEN done THEN 'done' ELSE 'backlog' END
     WHERE status IS NULL OR status NOT IN (${TASK_STATUSES.map((status) => `'${status}'`).join(", ")})`,
  );

  const { count } = db.prepare("SELECT COUNT(*) AS count FROM lists").get() as unknown as { count: number };
  if (count === 0) {
    db.prepare("INSERT INTO lists (name, createdAt) VALUES (?, ?)").run("Todos", new Date().toISOString());
  }
}

export class TaskStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    this.db = new DatabaseSync(file);
    ensureSchema(this.db);
  }

  close(): void {
    this.db.close();
  }

  // Consistent copy of the whole database (includes anything still in the WAL) to a new file.
  copyTo(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db.prepare("VACUUM INTO ?").run(file);
  }

  loadLists(): List[] {
    return this.db.prepare("SELECT id, name, createdAt FROM lists ORDER BY id").all() as unknown as List[];
  }

  createList(name: string): MutationResult<List> {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "List name cannot be empty." };
    }
    const createdAt = new Date().toISOString();
    const info = this.db.prepare("INSERT INTO lists (name, createdAt) VALUES (?, ?)").run(trimmed, createdAt);
    return { status: "ok", value: { id: Number(info.lastInsertRowid), name: trimmed, createdAt } };
  }

  // Same ordering as the CLI: priority first, each task followed by its children (an epic, its
  // stories, each story's issues).
  loadTasks(listId: number): Task[] {
    const rows = this.db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE listId = ? ORDER BY id`).all(listId) as unknown as TaskRow[];
    return sortTaskTree(rows.map(rowToTask));
  }

  // New tasks land in Backlog unless a column is given; creating one in Done checks it off.
  addTask(listId: number, text: string, details: { description?: string; status?: TaskStatus } = {}): MutationResult<Task> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Task title cannot be empty." };
    }
    const exists = this.db.prepare("SELECT id FROM lists WHERE id = ?").get(listId);
    if (!exists) {
      return { status: "not-found" };
    }
    const description = details.description?.trim() ?? "";
    const status = details.status ?? "backlog";
    const info = this.db
      .prepare(
        "INSERT INTO tasks (text, description, done, createdAt, parentId, listId, status) VALUES (?, ?, ?, ?, NULL, ?, ?)",
      )
      .run(trimmed, description, status === "done" ? 1 : 0, new Date().toISOString(), listId, status);
    return { status: "ok", value: rowToTask(this.getRow(Number(info.lastInsertRowid))!) };
  }

  // Changes a task's title and description. An empty title is refused; an empty description clears it.
  updateTask(id: number, changes: { text: string; description: string }): MutationResult<Task> {
    const row = this.getRow(id);
    if (!row) {
      return { status: "not-found" };
    }
    const text = changes.text.trim();
    if (text.length === 0) {
      return { status: "blocked", reason: "Task title cannot be empty." };
    }
    this.db.prepare("UPDATE tasks SET text = ?, description = ? WHERE id = ?").run(text, changes.description.trim(), id);
    return { status: "ok", value: rowToTask(this.getRow(id)!) };
  }

  // Like the CLI, a parent's priority carries over to its sub-items.
  setPriority(id: number, priority: boolean): MutationResult<Task> {
    const row = this.getRow(id);
    if (!row) {
      return { status: "not-found" };
    }
    this.db.prepare("UPDATE tasks SET priority = ? WHERE id = ?").run(priority ? 1 : 0, id);
    if (row.parentId === null) {
      this.db.prepare("UPDATE tasks SET priority = ? WHERE parentId = ?").run(priority ? 1 : 0, id);
    }
    return { status: "ok", value: rowToTask(this.getRow(id)!) };
  }

  // Sub-items (checklist items) are one level deep and live in their parent's list; any card,
  // including a story or issue, can have them. A completed parent is reopened, along with its own
  // parents, since it can't be done while it has open sub-items.
  addSubTask(parentId: number, text: string): MutationResult<Task> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Task text cannot be empty." };
    }
    const parent = this.getRow(parentId);
    if (!parent) {
      return { status: "not-found" };
    }
    if (parent.parentId !== null && parent.type === null) {
      return { status: "blocked", reason: "Sub-items cannot have their own sub-items." };
    }
    const createdAt = new Date().toISOString();
    const info = this.db
      .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId, status) VALUES (?, 0, ?, ?, ?, 'backlog')")
      .run(trimmed, createdAt, parentId, parent.listId);
    this.reopenParent(parentId);
    return { status: "ok", value: rowToTask(this.getRow(Number(info.lastInsertRowid))!) };
  }

  // Creates a typed card on the board. A story may sit under an epic and an issue under a story;
  // the card lives in its parent's list, and a completed parent (and its own parent) is reopened
  // since it now has open work.
  addCard(card: NewCard): MutationResult<Task> {
    const trimmed = typeof card.text === "string" ? card.text.trim() : "";
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Card title cannot be empty." };
    }
    if (!isTaskType(card.type)) {
      return { status: "blocked", reason: "Card type must be epic, story or issue." };
    }
    if (!isTaskStatus(card.status)) {
      return { status: "blocked", reason: "Unknown board column." };
    }

    let listId = card.listId;
    if (card.parentId !== null) {
      const parent = this.getRow(card.parentId);
      if (!parent) {
        return { status: "not-found" };
      }
      const parentType = PARENT_TYPE[card.type];
      if (parentType === null) {
        return { status: "blocked", reason: "Epics sit at the top and cannot have a parent." };
      }
      if (parent.type !== parentType) {
        return { status: "blocked", reason: card.type === "story" ? "A story can only sit under an epic." : "An issue can only sit under a story." };
      }
      listId = parent.listId;
    } else if (!this.db.prepare("SELECT id FROM lists WHERE id = ?").get(listId)) {
      return { status: "not-found" };
    }

    const done = card.status === "done" ? 1 : 0;
    const info = this.db
      .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId, status, type) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(trimmed, done, new Date().toISOString(), card.parentId, listId, card.status, card.type);
    if (card.parentId !== null && !done) {
      this.reopenParent(card.parentId);
    }
    return { status: "ok", value: rowToTask(this.getRow(Number(info.lastInsertRowid))!) };
  }

  private hasOpenChildren(id: number): boolean {
    const { count } = this.db
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ? AND done = 0")
      .get(id) as unknown as { count: number };
    return count > 0;
  }

  private getRow(id: number): TaskRow | undefined {
    return this.db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(id) as unknown as TaskRow | undefined;
  }

  // A parent can't be completed while sub-items are open; reopening a sub-item reopens its parent.
  toggleTask(id: number): MutationResult<Task> {
    const row = this.getRow(id);
    if (!row) {
      return { status: "not-found" };
    }

    const nextDone = !row.done;
    if (nextDone && this.hasOpenChildren(id)) {
      return { status: "blocked", reason: "Complete all sub-items before completing this item." };
    }

    // The checkbox and the Done column are the same fact; unchecking a done task sends it to To-do.
    const current = rowToTask(row).status;
    const nextStatus: TaskStatus = nextDone ? "done" : current === "done" ? "todo" : current;
    this.db.prepare("UPDATE tasks SET done = ?, status = ? WHERE id = ?").run(nextDone ? 1 : 0, nextStatus, id);
    if (!nextDone && row.parentId !== null) {
      this.reopenParent(row.parentId);
    }
    return { status: "ok", value: rowToTask(this.getRow(id)!) };
  }

  // Reopening a sub-item invalidates a completed parent, on the board as well as the checkbox, and
  // so on up the chain (an issue reopens its story, which reopens its epic).
  private reopenParent(parentId: number): void {
    const seen = new Set<number>();
    let id: number | null = parentId;
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      this.db.prepare("UPDATE tasks SET done = 0 WHERE id = ? AND done = 1").run(id);
      this.db.prepare("UPDATE tasks SET status = 'todo' WHERE id = ? AND status = 'done'").run(id);
      id = this.getRow(id)?.parentId ?? null;
    }
  }

  // Every task across all lists, in creation order. Sub-items are included so cards can show their
  // checklist; `groupByStatus` keeps them out of the columns.
  loadBoardTasks(): Task[] {
    const rows = this.db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks ORDER BY id`).all() as unknown as TaskRow[];
    return rows.map(rowToTask);
  }

  // Moves a task to a board column. The "done" column and the done checkbox are the same fact, so
  // moving into or out of it also completes or reopens the task.
  setStatus(id: number, status: TaskStatus): MutationResult<Task> {
    const row = this.getRow(id);
    if (!row) {
      return { status: "not-found" };
    }

    if (status === "done" && this.hasOpenChildren(id)) {
      return { status: "blocked", reason: "Complete all sub-items before completing this item." };
    }

    const done = status === "done" ? 1 : 0;
    this.db.prepare("UPDATE tasks SET status = ?, done = ? WHERE id = ?").run(status, done, id);
    if (!done && row.done && row.parentId !== null) {
      this.reopenParent(row.parentId);
    }
    return { status: "ok", value: rowToTask(this.getRow(id)!) };
  }

  removeTask(id: number): MutationResult<Task> {
    const row = this.getRow(id);
    if (!row) {
      return { status: "not-found" };
    }

    const { count } = this.db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ?").get(id) as unknown as { count: number };
    if (count > 0) {
      return { status: "blocked", reason: "Delete all sub-items first." };
    }

    this.db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
    return { status: "ok", value: rowToTask(row) };
  }
}
