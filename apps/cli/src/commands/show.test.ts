import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { showItem } from "./show.js";
import { editItem } from "./edit.js";
import { addTask, createList, getTask, setPriority, setStatus, toggleTask } from "../store.js";

describe("show and edit commands", () => {
  let tempHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
    process.env.HOME = tempHome;
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  function printed(spy: { mock: { calls: unknown[][] } }): unknown[] {
    return spy.mock.calls.map((call) => call[0]);
  }

  it("shows a task's title, column, list, description and sub-items", () => {
    const work = createList("Work");
    const task = addTask(work.id, "Fix login", null, { description: "Users get logged out.\nRepro: idle 5m" });
    setStatus(task.id, "in-progress");
    setPriority(task.id, true);
    const first = addTask(work.id, "Find the timeout", task.id);
    addTask(work.id, "Write a test", task.id);
    toggleTask(first.id);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    showItem(task.id);

    expect(printed(logSpy)).toEqual([
      "#1 Fix login ★",
      "Status: In progress · List: Work",
      "",
      "Users get logged out.\nRepro: idle 5m",
      "",
      "Sub-items (1/2):",
      "  [x] #2 Find the timeout",
      "  [ ] #3 Write a test",
    ]);
  });

  it("says when a task has no description", () => {
    const task = addTask(createList("Work").id, "Buy milk");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    showItem(task.id);

    expect(printed(logSpy)).toContain("(no description)");
  });

  it("reports a missing task when showing", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    showItem(9);

    expect(errorSpy).toHaveBeenCalledWith("No task found with id #9");
    expect(process.exitCode).toBe(1);
  });

  it("edits only the fields that are passed", () => {
    const task = addTask(createList("Work").id, "Fix login", null, { description: "Old notes" });
    vi.spyOn(console, "log").mockImplementation(() => {});

    editItem(task.id, { description: "New notes" });
    expect(getTask(task.id)).toMatchObject({ text: "Fix login", description: "New notes" });

    editItem(task.id, { title: "Fix login timeout" });
    expect(getTask(task.id)).toMatchObject({ text: "Fix login timeout", description: "New notes" });
  });

  it("fails when there is nothing to change, the title is empty or the task is missing", () => {
    const task = addTask(createList("Work").id, "Fix login");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    editItem(task.id, {});
    expect(errorSpy).toHaveBeenLastCalledWith("Nothing to change. Pass --title and/or --description.");

    editItem(task.id, { title: "  " });
    expect(errorSpy).toHaveBeenLastCalledWith("Task title cannot be empty.");

    editItem(9, { title: "x" });
    expect(errorSpy).toHaveBeenLastCalledWith("No task found with id #9");

    expect(process.exitCode).toBe(1);
    expect(getTask(task.id)?.text).toBe("Fix login");
  });
});
