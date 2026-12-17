import { DatabaseSync } from "node:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { TASK_STATUSES, type TaskStatus } from "./board";
import { PARENT_TYPE, isTaskType, sortTaskTree, type TaskType } from "./hierarchy";

export interface Task {
  id: number;
  text: string;
  done: boolean;
  parentId: number | null;
  priority: boolean;
  listId: number;
  status: TaskStatus | null;
  // Epic, story or issue for board cards; null for plain tasks.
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
  done: number;
  parentId: number | null;
  priority: number;
  listId: number;
  status: string | null;
  type: string | null;
  createdAt: string;
}

export type MutationResult<T> = { status: "ok"; value: T } | { status: "not-found" } | { status: "blocked"; reason: string };

const TASK_COLUMNS = "id, text, done, parentId, priority, listId, status, type, createdAt";

function rowToTask(row: TaskRow): Task {
  return {
    ...row,
    done: !!row.done,
    priority: !!row.priority,
    status: TASK_STATUSES.find((status) => status === row.status) ?? null,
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
      type TEXT
    )
  `);

  // Databases created before the board (status) or card types (type) lack these columns.
  const columns = db.prepare("PRAGMA table_info(tasks)").all() as unknown as { name: string }[];
  for (const name of ["status", "type"]) {
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE tasks ADD COLUMN ${name} TEXT`);
    }
  }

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

  // Same ordering as the CLI: priority first, each task followed by its children (epic, its
  // stories, each story's issues).
  loadTasks(listId: number): Task[] {
    const rows = this.db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE listId = ? ORDER BY id`).all(listId) as unknown as TaskRow[];
    return sortTaskTree(rows.map(rowToTask));
  }

  addTask(listId: number, text: string): MutationResult<Task> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Task text cannot be empty." };
    }
    const exists = this.db.prepare("SELECT id FROM lists WHERE id = ?").get(listId);
    if (!exists) {
      return { status: "not-found" };
    }
    const createdAt = new Date().toISOString();
    const info = this.db
      .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId) VALUES (?, 0, ?, NULL, ?)")
      .run(trimmed, createdAt, listId);
    return {
      status: "ok",
      value: { id: Number(info.lastInsertRowid), text: trimmed, done: false, parentId: null, priority: false, listId, status: null, type: null, createdAt },
    };
  }

  // Sub-items are one level deep and live in their parent's list. A completed parent is reopened,
  // since it can't be done while it has open sub-items.
  addSubTask(parentId: number, text: string): MutationResult<Task> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Task text cannot be empty." };
    }
    const parent = this.getTask(parentId);
    if (!parent) {
      return { status: "not-found" };
    }
    if (parent.parentId !== null) {
      return { status: "blocked", reason: "Sub-items cannot have their own sub-items." };
    }
    const createdAt = new Date().toISOString();
    const info = this.db
      .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId) VALUES (?, 0, ?, ?, ?)")
      .run(trimmed, createdAt, parentId, parent.listId);
    this.reopenParent(parentId);
    return {
      status: "ok",
      value: { id: Number(info.lastInsertRowid), text: trimmed, done: false, parentId, priority: false, listId: parent.listId, status: null, type: null, createdAt },
    };
  }

  // Creates a typed card straight onto the board. A story may sit under an epic and an issue under
  // a story; the card lives in its parent's list, and a completed parent (and its own parent) is
  // reopened since it now has open work.
  addCard(card: NewCard): MutationResult<Task> {
    const trimmed = typeof card.text === "string" ? card.text.trim() : "";
    if (trimmed.length === 0) {
      return { status: "blocked", reason: "Card title cannot be empty." };
    }
    if (!isTaskType(card.type)) {
      return { status: "blocked", reason: "Card type must be epic, story or issue." };
    }
    if (!TASK_STATUSES.includes(card.status)) {
      return { status: "blocked", reason: "Unknown board column." };
    }

    let listId = card.listId;
    if (card.parentId !== null) {
      const parent = this.getTask(card.parentId);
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
    return { status: "ok", value: rowToTask(this.getTask(Number(info.lastInsertRowid))!) };
  }

  // Epics and stories in every list, on the board or not: the parents a new card can pick from.
  loadCardParents(): Task[] {
    const rows = this.db
      .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE type IN ('epic', 'story') ORDER BY id`)
      .all() as unknown as TaskRow[];
    return rows.map(rowToTask);
  }

  private hasOpenChildren(id: number): boolean {
    const { count } = this.db
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ? AND done = 0")
      .get(id) as unknown as { count: number };
    return count > 0;
  }

  private getTask(id: number): TaskRow | undefined {
    return this.db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(id) as unknown as TaskRow | undefined;
  }

  // A parent can't be completed while sub-items are open; reopening a sub-item reopens its parent.
  toggleTask(id: number): MutationResult<Task> {
    const row = this.getTask(id);
    if (!row) {
      return { status: "not-found" };
    }

    const nextDone = !row.done;
    if (nextDone && this.hasOpenChildren(id)) {
      return { status: "blocked", reason: "Complete all sub-items before completing this item." };
    }

    this.db.prepare("UPDATE tasks SET done = ? WHERE id = ?").run(nextDone ? 1 : 0, id);
    // Tasks on the CLI's board keep their column in step with the checkbox.
    const status = this.db.prepare("SELECT status FROM tasks WHERE id = ?").get(id) as unknown as { status: string | null };
    if (status.status !== null) {
      if (nextDone) {
        this.db.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(id);
      } else if (status.status === "done") {
        this.db.prepare("UPDATE tasks SET status = 'todo' WHERE id = ?").run(id);
      }
    }
    if (!nextDone && row.parentId !== null) {
      this.reopenParent(row.parentId);
    }
    return { status: "ok", value: rowToTask(this.getTask(id)!) };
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
      id = this.getTask(id)?.parentId ?? null;
    }
  }

  // Every task that has a status, across all lists, in creation order.
  loadBoardTasks(): Task[] {
    const rows = this.db
      .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE status IS NOT NULL ORDER BY id`)
      .all() as unknown as TaskRow[];
    return rows.map(rowToTask);
  }

  // Sets a task's board status; null takes it off the board. The "done" column and the done
  // checkbox are the same fact, so moving into or out of it also completes or reopens the task.
  setStatus(id: number, status: TaskStatus | null): MutationResult<Task> {
    const row = this.getTask(id);
    if (!row) {
      return { status: "not-found" };
    }

    if (status === "done" && this.hasOpenChildren(id)) {
      return { status: "blocked", reason: "Complete all sub-items before completing this item." };
    }

    const done = status === "done" ? 1 : status === null ? row.done : 0;
    this.db.prepare("UPDATE tasks SET status = ?, done = ? WHERE id = ?").run(status, done, id);
    if (!done && row.done && row.parentId !== null) {
      this.reopenParent(row.parentId);
    }
    return { status: "ok", value: rowToTask(this.getTask(id)!) };
  }

  // Puts a task on the board in the column matching its checkbox; tasks already on it stay put.
  moveToBoard(id: number): MutationResult<Task> {
    const row = this.getTask(id);
    if (!row) {
      return { status: "not-found" };
    }
    if (row.status !== null) {
      return { status: "ok", value: rowToTask(row) };
    }
    return this.setStatus(id, row.done ? "done" : "backlog");
  }

  removeTask(id: number): MutationResult<Task> {
    const row = this.getTask(id);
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
