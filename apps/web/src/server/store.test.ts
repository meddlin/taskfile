import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TaskStore } from "./store";

let dir: string;
let file: string;
let store: TaskStore;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-web-"));
  file = path.join(dir, "nested", "tasks.db");
  store = new TaskStore(file);
});

afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ok = <T>(r: { status: string; value?: T }): T => {
  expect(r.status).toBe("ok");
  return (r as { value: T }).value;
};

describe("TaskStore", () => {
  it("creates the database (and its directory) with an empty board", () => {
    expect(fs.existsSync(file)).toBe(true);
    expect(store.loadBoardTasks()).toEqual([]);
  });

  it("persists tasks across reopening the file", () => {
    ok(store.addTask("  Buy milk  "));
    store.close();
    store = new TaskStore(file);
    expect(store.loadBoardTasks().map((t) => t.text)).toEqual(["Buy milk"]);
  });

  it("rejects a blank task title", () => {
    expect(store.addTask("   ")).toMatchObject({ status: "blocked" });
    expect(store.loadBoardTasks()).toEqual([]);
  });

  it("reports an unknown task as not-found", () => {
    expect(store.toggleTask(999)).toEqual({ status: "not-found" });
    expect(store.removeTask(999)).toEqual({ status: "not-found" });
  });

  // Lists are gone from the app, but a shared database can still have several. New sub-items and
  // child cards stay with their parent so the CLI's daily snapshots keep a family together.
  it("shows every list's tasks and keeps new children in their parent's list", () => {
    const raw = new DatabaseSync(file);
    raw.prepare("INSERT INTO lists (name, createdAt) VALUES ('Work', '')").run();
    const epic = Number(
      raw.prepare("INSERT INTO tasks (text, done, createdAt, listId, status, type) VALUES ('Launch', 0, '', 2, 'todo', 'epic')").run()
        .lastInsertRowid,
    );
    raw.close();

    const story = ok(store.addCard({ text: "Signup", type: "story", parentId: epic, status: "backlog" }));
    const item = ok(store.addSubTask(epic, "Pick a date"));
    const plain = ok(store.addTask("Plain"));

    expect(store.loadBoardTasks().map((t) => t.text)).toEqual(["Launch", "Signup", "Pick a date", "Plain"]);
    const check = new DatabaseSync(file);
    const listOf = (id: number) => (check.prepare("SELECT listId FROM tasks WHERE id = ?").get(id) as { listId: number }).listId;
    expect([story.id, item.id, plain.id].map(listOf)).toEqual([2, 2, 1]);
    check.close();
  });

  it("toggles done on and off, and removes tasks", () => {
    const task = ok(store.addTask("a"));
    expect(ok(store.toggleTask(task.id)).done).toBe(true);
    expect(ok(store.toggleTask(task.id)).done).toBe(false);
    ok(store.removeTask(task.id));
    expect(store.loadBoardTasks()).toEqual([]);
  });

  it("keeps a CLI board column in step with the checkbox", () => {
    const task = ok(store.addTask("a"));
    const raw = new DatabaseSync(file);
    raw.prepare("UPDATE tasks SET status = 'backlog' WHERE id = ?").run(task.id);
    const column = () => (raw.prepare("SELECT status FROM tasks WHERE id = ?").get(task.id) as { status: string }).status;

    ok(store.toggleTask(task.id));
    expect(column()).toBe("done");
    ok(store.toggleTask(task.id));
    expect(column()).toBe("todo");
    raw.close();
  });

  describe("status board", () => {
    it("puts new tasks in the backlog, or in the column asked for", () => {
      ok(store.addTask("open"));
      ok(store.addTask("shipped", { status: "done" }));

      expect(store.loadBoardTasks().map((t) => [t.text, t.status, t.done])).toEqual([
        ["open", "backlog", false],
        ["shipped", "done", true],
      ]);
    });

    it("syncs the done checkbox with the done column", () => {
      const task = ok(store.addTask("a"));

      expect(ok(store.setStatus(task.id, "done"))).toMatchObject({ status: "done", done: true });
      expect(ok(store.setStatus(task.id, "todo"))).toMatchObject({ status: "todo", done: false });
    });

    it("reports an unknown task as not-found", () => {
      expect(store.setStatus(999, "todo")).toEqual({ status: "not-found" });
      expect(store.updateTask(999, { text: "x", description: "" })).toEqual({ status: "not-found" });
      expect(store.setPriority(999, true)).toEqual({ status: "not-found" });
    });

    it("won't move a parent with open sub-items to done, and reopens it with its sub-item", () => {
      const parent = ok(store.addTask("parent"));
      const child = ok(store.addSubTask(parent.id, "child"));

      expect(store.setStatus(parent.id, "done")).toMatchObject({ status: "blocked" });

      ok(store.setStatus(child.id, "done"));
      ok(store.setStatus(parent.id, "done"));
      ok(store.setStatus(child.id, "todo"));
      expect(store.loadBoardTasks().find((t) => t.id === parent.id)).toMatchObject({ status: "todo", done: false });
    });

    it("files tasks without a column (old databases, older builds) by their checkbox on open", () => {
      const open = ok(store.addTask("open"));
      const finished = ok(store.addTask("finished", { status: "done" }));
      store.close();
      const raw = new DatabaseSync(file);
      raw.prepare("UPDATE tasks SET status = NULL").run();
      raw.close();

      store = new TaskStore(file);
      const raw2 = new DatabaseSync(file);
      const stored = raw2.prepare("SELECT id, status FROM tasks ORDER BY id").all();
      raw2.close();
      expect(stored).toEqual([
        { id: open.id, status: "backlog" },
        { id: finished.id, status: "done" },
      ]);
    });
  });

  describe("titles and descriptions", () => {
    it("stores a trimmed description with a new task", () => {
      const task = ok(store.addTask("Fix login", { description: "  Users get logged out.\nRepro: idle  " }));
      expect(task.description).toBe("Users get logged out.\nRepro: idle");
      expect(ok(store.addTask("Plain")).description).toBe("");
    });

    it("updates the title and description together, refusing an empty title", () => {
      const task = ok(store.addTask("Fix login", { description: "old" }));

      expect(ok(store.updateTask(task.id, { text: " Fix login bug ", description: "new\nnotes" }))).toMatchObject({
        text: "Fix login bug",
        description: "new\nnotes",
      });
      expect(store.updateTask(task.id, { text: "  ", description: "lost" })).toEqual({
        status: "blocked",
        reason: "Task title cannot be empty.",
      });
      expect(store.loadBoardTasks()[0]).toMatchObject({ text: "Fix login bug", description: "new\nnotes" });
    });

    it("adds the description column to a database the CLI created before descriptions", () => {
      store.close();
      fs.rmSync(file);
      const raw = new DatabaseSync(file);
      raw.exec("CREATE TABLE lists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, createdAt TEXT NOT NULL)");
      raw.exec(
        "CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, parentId INTEGER, priority INTEGER NOT NULL DEFAULT 0, listId INTEGER, status TEXT)",
      );
      raw.prepare("INSERT INTO lists (name, createdAt) VALUES ('Todos', '')").run();
      raw.prepare("INSERT INTO tasks (text, createdAt, listId) VALUES ('Old task', '', 1)").run();
      raw.close();

      store = new TaskStore(file);
      expect(store.loadBoardTasks()).toMatchObject([{ text: "Old task", description: "", status: "backlog" }]);
    });
  });

  describe("priority", () => {
    it("carries a parent's priority over to its sub-items", () => {
      const parent = ok(store.addTask("parent"));
      const child = ok(store.addSubTask(parent.id, "child"));

      ok(store.setPriority(parent.id, true));
      expect(store.loadBoardTasks().map((t) => [t.id, t.priority])).toEqual([
        [parent.id, true],
        [child.id, true],
      ]);

      ok(store.setPriority(child.id, false));
      expect(store.loadBoardTasks().map((t) => t.priority)).toEqual([true, false]);
    });
  });

  describe("addSubTask", () => {
    it("adds a trimmed, open sub-item to its parent's checklist", () => {
      const parent = ok(store.addTask("parent"));
      const child = ok(store.addSubTask(parent.id, "  child  "));

      expect(child).toMatchObject({ text: "child", parentId: parent.id, type: null, done: false });
    });

    it("reopens a completed parent", () => {
      const parent = ok(store.addTask("parent"));
      ok(store.toggleTask(parent.id));
      ok(store.addSubTask(parent.id, "child"));

      expect(store.loadBoardTasks().map((t) => t.done)).toEqual([false, false]);
    });

    it("rejects empty text, unknown parents and nested sub-items", () => {
      const parent = ok(store.addTask("parent"));
      const child = ok(store.addSubTask(parent.id, "child"));

      expect(store.addSubTask(parent.id, "   ")).toMatchObject({ status: "blocked" });
      expect(store.addSubTask(9999, "orphan")).toEqual({ status: "not-found" });
      expect(store.addSubTask(child.id, "grandchild")).toMatchObject({ status: "blocked" });
      expect(store.loadBoardTasks()).toHaveLength(2);
    });
  });

  // Sub-items are created by the CLI/TUI; the web app must respect the same rules on a shared file.
  describe("sub-items created by the CLI", () => {
    function addSubItem(parentId: number, listId: number): number {
      const raw = new DatabaseSync(file);
      const info = raw
        .prepare("INSERT INTO tasks (text, done, createdAt, parentId, listId) VALUES ('child', 0, ?, ?, ?)")
        .run(new Date().toISOString(), parentId, listId);
      raw.close();
      return Number(info.lastInsertRowid);
    }

    it("blocks completing or deleting a parent with open sub-items", () => {
      const parent = ok(store.addTask("parent"));
      const childId = addSubItem(parent.id, 1);

      expect(store.toggleTask(parent.id)).toMatchObject({ status: "blocked" });
      expect(store.removeTask(parent.id)).toMatchObject({ status: "blocked" });

      ok(store.toggleTask(childId));
      ok(store.toggleTask(parent.id));
      // Reopening the child reopens the parent.
      ok(store.toggleTask(childId));
      expect(store.loadBoardTasks().map((t) => t.done)).toEqual([false, false]);
    });
  });

  // Epics, stories and issues are created on the board; they reuse parentId, so the sub-item rules
  // (no completing or deleting a parent with open children) apply at every level.
  describe("cards", () => {
    function card(type: "epic" | "story" | "issue", parentId: number | null = null, text: string = type) {
      return ok(store.addCard({ text, type, parentId, status: "backlog" }));
    }

    it("creates a card in the chosen column, under its parent", () => {
      const epic = ok(store.addCard({ text: " Launch ", type: "epic", parentId: null, status: "todo" }));
      const story = ok(store.addCard({ text: "Signup", type: "story", parentId: epic.id, status: "in-progress" }));

      expect(epic).toMatchObject({ text: "Launch", type: "epic", status: "todo", done: false });
      expect(story).toMatchObject({ type: "story", parentId: epic.id, status: "in-progress" });
      expect(store.loadBoardTasks().map((t) => t.id)).toEqual([epic.id, story.id]);
    });

    it("only lets a story sit under an epic and an issue under a story", () => {
      const epic = card("epic");
      const story = card("story", epic.id);
      const issue = card("issue", story.id);
      const plain = ok(store.addTask("plain"));
      const add = (type: "epic" | "story" | "issue", parentId: number) =>
        store.addCard({ text: "x", type, parentId, status: "backlog" });

      expect(add("issue", epic.id)).toEqual({ status: "blocked", reason: "An issue can only sit under a story." });
      expect(add("story", issue.id)).toEqual({ status: "blocked", reason: "A story can only sit under an epic." });
      expect(add("story", plain.id)).toMatchObject({ status: "blocked" });
      expect(add("epic", epic.id)).toMatchObject({ status: "blocked" });
      expect(add("issue", 9999)).toEqual({ status: "not-found" });
      expect(store.loadBoardTasks().map((t) => t.id)).toEqual([epic.id, story.id, issue.id, plain.id]);
    });

    it("rejects a blank title, an unknown type or column", () => {
      const base = { text: "x", type: "issue" as const, parentId: null, status: "backlog" as const };
      // Server functions pass input straight through, so the store checks the values itself.
      expect(store.addCard({ ...base, text: "  " })).toMatchObject({ status: "blocked" });
      expect(store.addCard({ ...base, type: "bug" as never })).toMatchObject({ status: "blocked" });
      expect(store.addCard({ ...base, status: "later" as never })).toMatchObject({ status: "blocked" });
    });

    it("won't complete a story or epic with open children, and reopening an issue reopens the whole chain", () => {
      const epic = card("epic");
      const story = card("story", epic.id);
      const issue = card("issue", story.id);

      expect(store.setStatus(story.id, "done")).toMatchObject({ status: "blocked" });
      expect(store.toggleTask(story.id)).toMatchObject({ status: "blocked" });
      ok(store.setStatus(issue.id, "done"));
      ok(store.setStatus(story.id, "done"));
      ok(store.setStatus(epic.id, "done"));

      ok(store.setStatus(issue.id, "in-progress"));
      const byId = new Map(store.loadBoardTasks().map((t) => [t.id, t]));
      expect(byId.get(story.id)).toMatchObject({ done: false, status: "todo" });
      expect(byId.get(epic.id)).toMatchObject({ done: false, status: "todo" });
    });

    it("reopens a completed story and its epic when a new issue is added under it", () => {
      const epic = card("epic");
      const story = card("story", epic.id);
      ok(store.setStatus(story.id, "done"));
      ok(store.setStatus(epic.id, "done"));

      card("issue", story.id);

      expect(store.loadBoardTasks().map((t) => t.status)).toEqual(["todo", "todo", "backlog"]);
    });

    it("lets a story keep its own checklist, while a plain sub-item still can't nest", () => {
      const story = card("story");
      const item = ok(store.addSubTask(story.id, "write copy"));
      expect(item).toMatchObject({ parentId: story.id, type: null });
      expect(store.addSubTask(item.id, "nested")).toMatchObject({ status: "blocked" });
    });

    it("won't delete a story that still has issues", () => {
      const story = card("story");
      const issue = card("issue", story.id);
      expect(store.removeTask(story.id)).toMatchObject({ status: "blocked" });
      ok(store.removeTask(issue.id));
      ok(store.removeTask(story.id));
    });
  });

  it("adds the type column to a database made before card types", () => {
    store.close();
    const legacyFile = path.join(dir, "legacy.db");
    const raw = new DatabaseSync(legacyFile);
    raw.exec(`
      CREATE TABLE lists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL, parentId INTEGER, priority INTEGER NOT NULL DEFAULT 0, listId INTEGER, status TEXT
      );
      INSERT INTO lists (name, createdAt) VALUES ('Todos', '');
      INSERT INTO tasks (text, createdAt, listId, status) VALUES ('old', '', 1, 'todo');
    `);
    raw.close();

    store = new TaskStore(legacyFile);
    expect(store.loadBoardTasks()).toMatchObject([{ text: "old", type: null }]);
    expect(ok(store.addCard({ text: "new", type: "epic", parentId: null, status: "backlog" })).type).toBe("epic");
  });
});
