import { DatabaseSync } from "node:sqlite";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TASK_STATUSES, type TaskStatus } from "./board.js";
import { PARENT_TYPE, isTaskType, sortTaskTree, type TaskType } from "./hierarchy.js";

export interface Task {
  id: number;
  text: string;
  done: boolean;
  parentId: number | null;
  priority: boolean;
  listId: number;
  status: TaskStatus | null;
  // Epic, story or issue for board cards (created by the web app's board); null for plain tasks.
  type: TaskType | null;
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

const TASK_COLUMNS = "id, text, done, parentId, priority, listId, status, type, createdAt";

export interface List {
  id: number;
  name: string;
  createdAt: string;
}

interface ListRow {
  id: number;
  name: string;
  createdAt: string;
}

export type ToggleResult =
  | { status: "ok"; task: Task }
  | { status: "not-found" }
  | { status: "blocked"; reason: string };

export type RemoveResult =
  | { status: "ok"; task: Task }
  | { status: "not-found" }
  | { status: "blocked"; reason: string };

export type UpdateResult =
  | { status: "ok"; task: Task }
  | { status: "not-found" }
  | { status: "blocked"; reason: string };

export interface NewCard {
  text: string;
  type: TaskType;
  // An epic for a story, a story for an issue; null for none. The card joins its parent's list.
  parentId: number | null;
  // Used when there is no parent.
  listId: number;
  status: TaskStatus;
}

export type ListUpdateResult =
  | { status: "ok"; list: List }
  | { status: "not-found" }
  | { status: "blocked"; reason: string };

let db: DatabaseSync | undefined;
let dbPath: string | undefined;

function getStoreDir(): string {
  return path.join(os.homedir(), ".taskfile");
}

function getStoreFile(): string {
  return path.join(getStoreDir(), "tasks.db");
}

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    text: row.text,
    done: !!row.done,
    parentId: row.parentId,
    priority: !!row.priority,
    listId: row.listId,
    status: TASK_STATUSES.find((status) => status === row.status) ?? null,
    type: isTaskType(row.type) ? row.type : null,
    createdAt: row.createdAt,
  };
}

function rowToList(row: ListRow): List {
  return { id: row.id, name: row.name, createdAt: row.createdAt };
}

function ensureSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      createdAt TEXT NOT NULL
    )
  `);

  database.exec(`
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

  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      createdAt TEXT NOT NULL
    )
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshot_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshotId INTEGER NOT NULL REFERENCES snapshots(id),
      name TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      orderIndex INTEGER NOT NULL
    )
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshot_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshotListId INTEGER NOT NULL REFERENCES snapshot_lists(id),
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 0,
      parentSnapshotTaskId INTEGER REFERENCES snapshot_tasks(id),
      createdAt TEXT NOT NULL,
      orderIndex INTEGER NOT NULL
    )
  `);

  const columns = database.prepare("PRAGMA table_info(tasks)").all() as unknown as { name: string }[];
  const hasParentId = columns.some((column) => column.name === "parentId");
  if (!hasParentId) {
    database.exec("ALTER TABLE tasks ADD COLUMN parentId INTEGER REFERENCES tasks(id)");
  }

  const hasPriority = columns.some((column) => column.name === "priority");
  if (!hasPriority) {
    database.exec("ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
  }

  const hasListId = columns.some((column) => column.name === "listId");
  if (!hasListId) {
    database.exec("ALTER TABLE tasks ADD COLUMN listId INTEGER REFERENCES lists(id)");
  }

  const hasStatus = columns.some((column) => column.name === "status");
  if (!hasStatus) {
    database.exec("ALTER TABLE tasks ADD COLUMN status TEXT");
  }

  const hasType = columns.some((column) => column.name === "type");
  if (!hasType) {
    database.exec("ALTER TABLE tasks ADD COLUMN type TEXT");
  }

  const { count } = database.prepare("SELECT COUNT(*) AS count FROM lists").get() as unknown as { count: number };
  let defaultListId: number;
  if (count === 0) {
    const createdAt = new Date().toISOString();
    const info = database.prepare("INSERT INTO lists (name, createdAt) VALUES (?, ?)").run("Todos", createdAt);
    defaultListId = Number(info.lastInsertRowid);
  } else {
    const first = database.prepare("SELECT id FROM lists ORDER BY id LIMIT 1").get() as unknown as { id: number };
    defaultListId = first.id;
  }

  database.prepare("UPDATE tasks SET listId = ? WHERE listId IS NULL").run(defaultListId);
}

export function getDb(): DatabaseSync {
  const currentPath = getStoreFile();

  if (db && dbPath === currentPath) {
    return db;
  }

  if (db) {
    db.close();
  }

  const storeDir = getStoreDir();
  if (!fs.existsSync(storeDir)) {
    fs.mkdirSync(storeDir, { recursive: true });
  }

  db = new DatabaseSync(currentPath);
  ensureSchema(db);
  dbPath = currentPath;

  return db;
}

// Priority first, each task followed by its children (an epic, its stories, each story's issues).
export function loadTasks(listId: number): Task[] {
  const rows = getDb().prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE listId = ? ORDER BY id`).all(listId) as unknown as TaskRow[];
  return sortTaskTree(rows.map(rowToTask));
}

export function addTask(listId: number, text: string, parentId: number | null = null): Task {
  const createdAt = new Date().toISOString();
  const info = getDb()
    .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId) VALUES (?, 0, ?, ?, ?)")
    .run(text, createdAt, parentId, listId);
  return { id: Number(info.lastInsertRowid), text, done: false, parentId, priority: false, listId, status: null, type: null, createdAt };
}

export function loadLists(): List[] {
  const rows = getDb().prepare("SELECT id, name, createdAt FROM lists ORDER BY id").all() as unknown as ListRow[];
  return rows.map(rowToList);
}

export function createList(name: string): List {
  const trimmed = name.trim();
  const createdAt = new Date().toISOString();
  const info = getDb().prepare("INSERT INTO lists (name, createdAt) VALUES (?, ?)").run(trimmed, createdAt);
  return { id: Number(info.lastInsertRowid), name: trimmed, createdAt };
}

export function renameList(id: number, name: string): ListUpdateResult {
  const row = getDb().prepare("SELECT id, name, createdAt FROM lists WHERE id = ?").get(id) as unknown as
    | ListRow
    | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { status: "blocked", reason: "List name cannot be empty." };
  }

  getDb().prepare("UPDATE lists SET name = ? WHERE id = ?").run(trimmed, id);

  return { status: "ok", list: { ...rowToList(row), name: trimmed } };
}

// Deletes a list and every task in it. The last remaining list can't be deleted: the app always
// needs at least one list to land on.
export function deleteList(id: number): ListUpdateResult {
  const row = getDb().prepare("SELECT id, name, createdAt FROM lists WHERE id = ?").get(id) as unknown as
    | ListRow
    | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  if (loadLists().length <= 1) {
    return { status: "blocked", reason: "Can't delete the only list." };
  }

  // Sub-items reference their parent task, so they go first to keep the foreign key satisfied.
  getDb().prepare("DELETE FROM tasks WHERE listId = ? AND parentId IS NOT NULL").run(id);
  getDb().prepare("DELETE FROM tasks WHERE listId = ?").run(id);
  getDb().prepare("DELETE FROM lists WHERE id = ?").run(id);

  return { status: "ok", list: rowToList(row) };
}

export function getDefaultListId(): number {
  return loadLists()[0]!.id;
}

export function removeTask(id: number): RemoveResult {
  const row = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  if (hasSubItems(id)) {
    return { status: "blocked", reason: "Delete all sub-items first." };
  }

  getDb().prepare("DELETE FROM tasks WHERE id = ?").run(id);
  return { status: "ok", task: rowToTask(row) };
}

// Reopening a sub-item invalidates a completed parent, on the board as well as the checkbox, and
// so on up the chain (an issue reopens its story, which reopens its epic).
function reopenParent(parentId: number): void {
  const seen = new Set<number>();
  let id: number | null = parentId;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    getDb().prepare("UPDATE tasks SET done = 0 WHERE id = ? AND done = 1").run(id);
    getDb().prepare("UPDATE tasks SET status = 'todo' WHERE id = ? AND status = 'done'").run(id);
    const row = getDb().prepare("SELECT parentId FROM tasks WHERE id = ?").get(id) as unknown as
      | { parentId: number | null }
      | undefined;
    id = row?.parentId ?? null;
  }
}

function hasOpenSubItems(id: number): boolean {
  const { count } = getDb()
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ? AND done = 0")
    .get(id) as unknown as { count: number };
  return count > 0;
}

export function toggleTask(id: number): ToggleResult {
  const row = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  const nextDone = !row.done;

  if (nextDone && hasOpenSubItems(id)) {
    return { status: "blocked", reason: "Complete all sub-items before completing this item." };
  }

  getDb()
    .prepare("UPDATE tasks SET done = ? WHERE id = ?")
    .run(nextDone ? 1 : 0, id);

  if (!nextDone && row.parentId !== null) {
    reopenParent(row.parentId);
  }

  // Tasks on the board keep their column in step with the checkbox.
  if (row.status !== null) {
    if (nextDone) {
      getDb().prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(id);
    } else if (row.status === "done") {
      getDb().prepare("UPDATE tasks SET status = 'todo' WHERE id = ?").run(id);
    }
  }

  const updated = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow;
  return { status: "ok", task: rowToTask(updated) };
}

export function updateTask(id: number, text: string): UpdateResult {
  const row = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { status: "blocked", reason: "Task text cannot be empty." };
  }

  getDb().prepare("UPDATE tasks SET text = ? WHERE id = ?").run(trimmed, id);

  return { status: "ok", task: { ...rowToTask(row), text: trimmed } };
}

// Counts all tasks flat, ignoring parentId (main items and sub-items count equally).
export function computeProgress(tasks: Task[]): { done: number; total: number; percent: number } {
  const total = tasks.length;
  const done = tasks.filter((task) => task.done).length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return { done, total, percent };
}

export function hasSubItems(id: number): boolean {
  const { count } = getDb()
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ?")
    .get(id) as unknown as { count: number };
  return count > 0;
}

export function setPriority(id: number, priority: boolean): UpdateResult {
  const row = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  getDb()
    .prepare("UPDATE tasks SET priority = ? WHERE id = ?")
    .run(priority ? 1 : 0, id);

  if (row.parentId === null) {
    getDb()
      .prepare("UPDATE tasks SET priority = ? WHERE parentId = ?")
      .run(priority ? 1 : 0, id);
  }

  const updated = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow;
  return { status: "ok", task: rowToTask(updated) };
}

// Every task that has a status, across all lists, in creation order.
export function loadBoardTasks(): Task[] {
  const rows = getDb()
    .prepare(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE status IS NOT NULL ORDER BY id`,
    )
    .all() as unknown as TaskRow[];
  return rows.map(rowToTask);
}

// Sets a task's board status; null takes it off the board. The "done" column and the done
// checkbox are the same fact, so moving into or out of it also completes or reopens the task.
export function setStatus(id: number, status: TaskStatus | null): UpdateResult {
  const row = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow | undefined;

  if (!row) {
    return { status: "not-found" };
  }

  if (status === "done" && hasOpenSubItems(id)) {
    return { status: "blocked", reason: "Complete all sub-items before completing this item." };
  }

  const done = status === "done" ? 1 : status === null ? row.done : 0;
  getDb().prepare("UPDATE tasks SET status = ?, done = ? WHERE id = ?").run(status, done, id);

  if (!done && row.done && row.parentId !== null) {
    reopenParent(row.parentId);
  }

  const updated = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
    .get(id) as unknown as TaskRow;
  return { status: "ok", task: rowToTask(updated) };
}

// Puts a task on the board in the column matching its checkbox; tasks already on it stay put.
export function moveToBoard(id: number): UpdateResult {
  const row = getDb().prepare("SELECT done, status FROM tasks WHERE id = ?").get(id) as unknown as
    | { done: number; status: string | null }
    | undefined;
  if (!row) {
    return { status: "not-found" };
  }
  if (row.status !== null) {
    return setStatus(id, TASK_STATUSES.find((status) => status === row.status) ?? "backlog");
  }
  return setStatus(id, row.done ? "done" : "backlog");
}

// Creates a typed card straight onto the board, with the same rules as the web app's addCard: a
// story may sit under an epic and an issue under a story; the card lives in its parent's list, and
// a completed parent (and its own parent) is reopened since it now has open work.
export function addCard(card: NewCard): UpdateResult {
  const trimmed = card.text.trim();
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
    const parent = getDb().prepare("SELECT listId, type FROM tasks WHERE id = ?").get(card.parentId) as unknown as
      | { listId: number; type: string | null }
      | undefined;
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
  } else if (!getDb().prepare("SELECT id FROM lists WHERE id = ?").get(listId)) {
    return { status: "not-found" };
  }

  const done = card.status === "done" ? 1 : 0;
  const info = getDb()
    .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId, status, type) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(trimmed, done, new Date().toISOString(), card.parentId, listId, card.status, card.type);
  if (card.parentId !== null && !done) {
    reopenParent(card.parentId);
  }
  const row = getDb().prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(Number(info.lastInsertRowid)) as unknown as TaskRow;
  return { status: "ok", task: rowToTask(row) };
}

// Epics and stories in every list, on the board or not: the parents a new card can pick from.
export function loadCardParents(): Task[] {
  const rows = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE type IN ('epic', 'story') ORDER BY id`)
    .all() as unknown as TaskRow[];
  return rows.map(rowToTask);
}
