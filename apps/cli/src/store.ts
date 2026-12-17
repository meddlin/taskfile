import { DatabaseSync } from "node:sqlite";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { defaultStatus, isTaskStatus, TASK_STATUSES, type TaskStatus } from "./board.js";
import { PARENT_TYPE, isTaskType, sortTaskTree, type TaskType } from "./hierarchy.js";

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

export type ListUpdateResult =
  | { status: "ok"; list: List }
  | { status: "not-found" }
  | { status: "blocked"; reason: string };

const TASK_COLUMNS = "id, text, description, done, parentId, priority, listId, status, type, createdAt";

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
    description: row.description ?? "",
    done: !!row.done,
    parentId: row.parentId,
    priority: !!row.priority,
    listId: row.listId,
    status: TASK_STATUSES.find((status) => status === row.status) ?? defaultStatus(!!row.done),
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
      description TEXT NOT NULL DEFAULT '',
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
  const hasColumn = (name: string): boolean => columns.some((column) => column.name === name);

  if (!hasColumn("parentId")) {
    database.exec("ALTER TABLE tasks ADD COLUMN parentId INTEGER REFERENCES tasks(id)");
  }
  if (!hasColumn("priority")) {
    database.exec("ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("listId")) {
    database.exec("ALTER TABLE tasks ADD COLUMN listId INTEGER REFERENCES lists(id)");
  }
  if (!hasColumn("status")) {
    database.exec("ALTER TABLE tasks ADD COLUMN status TEXT");
  }
  if (!hasColumn("description")) {
    database.exec("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  // Card types (epic, story, issue); null for plain tasks.
  if (!hasColumn("type")) {
    database.exec("ALTER TABLE tasks ADD COLUMN type TEXT");
  }

  // Every task lives on the board. Tasks from before that (or written by an older build sharing
  // this file) get the column matching their checkbox. Runs on every open, so it stays cheap.
  database.exec(
    `UPDATE tasks SET status = CASE WHEN done THEN 'done' ELSE 'backlog' END
     WHERE status IS NULL OR status NOT IN (${TASK_STATUSES.map((status) => `'${status}'`).join(", ")})`,
  );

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

function getTaskRow(id: number): TaskRow | undefined {
  return getDb().prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(id) as unknown as TaskRow | undefined;
}

export function getTask(id: number): Task | undefined {
  const row = getTaskRow(id);
  return row ? rowToTask(row) : undefined;
}

// Priority first, each task followed by its children (an epic, its stories, each story's issues).
export function loadTasks(listId: number): Task[] {
  const rows = getDb().prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE listId = ? ORDER BY id`).all(listId) as unknown as TaskRow[];
  return sortTaskTree(rows.map(rowToTask));
}

export function loadSubTasks(parentId: number): Task[] {
  const rows = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE parentId = ? ORDER BY id`)
    .all(parentId) as unknown as TaskRow[];
  return rows.map(rowToTask);
}

export interface NewTaskDetails {
  description?: string;
  // Column to create the task in; defaults to Backlog. Creating it in Done also checks it off.
  status?: TaskStatus;
}

export function addTask(listId: number, text: string, parentId: number | null = null, details: NewTaskDetails = {}): Task {
  const createdAt = new Date().toISOString();
  const description = details.description?.trim() ?? "";
  const status = details.status ?? "backlog";
  const done = status === "done";
  const info = getDb()
    .prepare(
      "INSERT INTO tasks (text, description, done, createdAt, parentId, listId, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(text, description, done ? 1 : 0, createdAt, parentId, listId, status);
  // A parent can't stay done with an open sub-item.
  if (parentId !== null && !done) {
    reopenParent(parentId);
  }
  return {
    id: Number(info.lastInsertRowid),
    text,
    description,
    done,
    parentId,
    priority: false,
    listId,
    status,
    type: null,
    createdAt,
  };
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
  const row = getTaskRow(id);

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
    id = getTaskRow(id)?.parentId ?? null;
  }
}

function hasOpenSubItems(id: number): boolean {
  const { count } = getDb()
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE parentId = ? AND done = 0")
    .get(id) as unknown as { count: number };
  return count > 0;
}

// The checkbox and the Done column are the same fact: checking a task moves it to Done, and
// unchecking a done task moves it back to To-do.
export function toggleTask(id: number): ToggleResult {
  const row = getTaskRow(id);

  if (!row) {
    return { status: "not-found" };
  }

  const nextDone = !row.done;

  if (nextDone && hasOpenSubItems(id)) {
    return { status: "blocked", reason: "Complete all sub-items before completing this item." };
  }

  const current = rowToTask(row).status;
  const nextStatus: TaskStatus = nextDone ? "done" : current === "done" ? "todo" : current;
  getDb()
    .prepare("UPDATE tasks SET done = ?, status = ? WHERE id = ?")
    .run(nextDone ? 1 : 0, nextStatus, id);

  if (!nextDone && row.parentId !== null) {
    reopenParent(row.parentId);
  }

  return { status: "ok", task: rowToTask(getTaskRow(id)!) };
}

// Changes a task's title and, when given, its description. An empty title is refused; an empty
// description clears it.
export function updateTask(id: number, text: string, description?: string): UpdateResult {
  const row = getTaskRow(id);

  if (!row) {
    return { status: "not-found" };
  }

  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { status: "blocked", reason: "Task title cannot be empty." };
  }

  const nextDescription = description === undefined ? (row.description ?? "") : description.trim();
  getDb().prepare("UPDATE tasks SET text = ?, description = ? WHERE id = ?").run(trimmed, nextDescription, id);

  return { status: "ok", task: { ...rowToTask(row), text: trimmed, description: nextDescription } };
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
  const row = getTaskRow(id);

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

  return { status: "ok", task: rowToTask(getTaskRow(id)!) };
}

// Every task across all lists, in creation order. Sub-items are included so cards can show their
// checklist; `groupByStatus` keeps them out of the columns.
export function loadBoardTasks(): Task[] {
  const rows = getDb().prepare(`SELECT ${TASK_COLUMNS} FROM tasks ORDER BY id`).all() as unknown as TaskRow[];
  return rows.map(rowToTask);
}

// Moves a task to a board column. The "done" column and the done checkbox are the same fact, so
// moving into or out of it also completes or reopens the task.
export function setStatus(id: number, status: TaskStatus): UpdateResult {
  const row = getTaskRow(id);

  if (!row) {
    return { status: "not-found" };
  }

  if (status === "done" && hasOpenSubItems(id)) {
    return { status: "blocked", reason: "Complete all sub-items before completing this item." };
  }

  const done = status === "done" ? 1 : 0;
  getDb().prepare("UPDATE tasks SET status = ?, done = ? WHERE id = ?").run(status, done, id);

  if (!done && row.done && row.parentId !== null) {
    reopenParent(row.parentId);
  }

  return { status: "ok", task: rowToTask(getTaskRow(id)!) };
}

// Creates a typed card on the board, with the same rules as the web app's addCard: a story may
// sit under an epic and an issue under a story; the card lives in its parent's list, and a
// completed parent (and its own parent) is reopened since it now has open work.
export function addCard(card: NewCard): UpdateResult {
  const trimmed = card.text.trim();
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
    const parent = getTaskRow(card.parentId);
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
  return { status: "ok", task: rowToTask(getTaskRow(Number(info.lastInsertRowid))!) };
}

// Epics and stories in every list: the parents a new card can pick from.
export function loadCardParents(): Task[] {
  const rows = getDb()
    .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE type IN ('epic', 'story') ORDER BY id`)
    .all() as unknown as TaskRow[];
  return rows.map(rowToTask);
}
