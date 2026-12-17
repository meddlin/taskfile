import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PNG } from "pngjs";
import { render } from "ink-testing-library";
import { App } from "./App.js";
import type { Page } from "./Sidebar.js";
import {
  addCard,
  addTask,
  loadBoardTasks,
  createList,
  getDefaultListId,
  getTask,
  loadLists,
  loadSubTasks,
  loadTasks,
  setStatus,
  toggleTask,
} from "../store.js";
import { loadSettings, saveSettings } from "../settings.js";
import { captureSnapshot, listSnapshots } from "../snapshots.js";

function delay(ms = 50): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ink-text-input tracks cursor offset in local state that's only refreshed on
// re-render, so multiple backspace bytes sent in a single stdin.write() are
// processed against the same stale closure. Sending one at a time (like real
// keystrokes) lets React re-render between each.
async function backspace(stdin: { write: (data: string) => void }, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    stdin.write("\x7F");
    await delay();
  }
}

// Most tests exercise a list page; the app itself opens on the board.
function listPage(): Page {
  return { type: "list", listId: getDefaultListId() };
}

describe("App", () => {
  let tempHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
    process.env.HOME = tempHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  });

  it("toggles the selected task's done state with space", async () => {
    addTask(getDefaultListId(), "Buy milk");
    addTask(getDefaultListId(), "Walk the dog");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("j");
    await delay();
    stdin.write(" ");
    await delay();

    const tasks = loadTasks(getDefaultListId());
    expect(tasks.find((t) => t.text === "Walk the dog")?.done).toBe(true);
    expect(tasks.find((t) => t.text === "Buy milk")?.done).toBe(false);

    unmount();
  });

  it("updates the progress bar live as tasks are toggled done", async () => {
    addTask(getDefaultListId(), "Buy milk");
    addTask(getDefaultListId(), "Walk the dog");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    expect(lastFrame()).toContain("Progress 0 %");

    stdin.write(" ");
    await delay();

    expect(lastFrame()).toContain("Progress 50 %");

    unmount();
  });

  it("removes the selected task after confirming with y", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("d");
    await delay();
    stdin.write("y");
    await delay();

    expect(loadTasks(getDefaultListId())).toHaveLength(0);

    unmount();
  });

  it("does not remove the selected task when the delete is cancelled", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("d");
    await delay();
    stdin.write("n");
    await delay();

    expect(loadTasks(getDefaultListId())).toHaveLength(1);

    unmount();
  });

  it("adds a new task from the add-mode text input", async () => {
    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("a");
    await delay();
    stdin.write("Write plan doc");
    await delay();
    stdin.write("\r");
    await delay();

    const tasks = loadTasks(getDefaultListId());
    expect(tasks).toHaveLength(1);
    expect(tasks[0].text).toBe("Write plan doc");

    unmount();
  });

  it("adds a sub-item under the selected main item with s", async () => {
    addTask(getDefaultListId(), "Plan trip");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("s");
    await delay();
    stdin.write("Book flights");
    await delay();
    stdin.write("\r");
    await delay();

    const tasks = loadTasks(getDefaultListId());
    const subItem = tasks.find((t) => t.text === "Book flights");
    expect(subItem?.parentId).toBe(1);

    unmount();
  });

  it("adds a sibling sub-item when s is pressed with a sub-item selected", async () => {
    addTask(getDefaultListId(), "Plan trip");
    addTask(getDefaultListId(), "Book flights", 1);

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("j"); // select the sub-item
    await delay();
    stdin.write("s");
    await delay();
    stdin.write("Book hotel");
    await delay();
    stdin.write("\r");
    await delay();

    const tasks = loadTasks(getDefaultListId());
    const sibling = tasks.find((t) => t.text === "Book hotel");
    expect(sibling?.parentId).toBe(1);

    unmount();
  });

  it("blocks completing a main item with an incomplete sub-item and shows a message", async () => {
    addTask(getDefaultListId(), "Plan trip");
    addTask(getDefaultListId(), "Book flights", 1);

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write(" "); // try to complete the main item
    await delay();

    expect(loadTasks(getDefaultListId()).find((t) => t.id === 1)?.done).toBe(false);
    expect(lastFrame()).toContain("Complete all sub-items before completing this item.");

    unmount();
  });

  it("reverts an already-complete main item to incomplete when a sub-item is unchecked", async () => {
    addTask(getDefaultListId(), "Plan trip");
    addTask(getDefaultListId(), "Book flights", 1);
    toggleTask(2);
    toggleTask(1);

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("j"); // select the sub-item
    await delay();
    stdin.write(" "); // uncheck it
    await delay();

    expect(loadTasks(getDefaultListId()).find((t) => t.id === 1)?.done).toBe(false);

    unmount();
  });

  it("blocks deleting a main item with sub-items and shows a message instead of prompting", async () => {
    addTask(getDefaultListId(), "Plan trip");
    addTask(getDefaultListId(), "Book flights", 1);

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("d");
    await delay();

    expect(lastFrame()).not.toContain("(y/n)");
    expect(lastFrame()).toContain("Delete all sub-items first.");
    expect(loadTasks(getDefaultListId())).toHaveLength(2);

    unmount();
  });

  it("clears a shown message on the next navigation keypress", async () => {
    addTask(getDefaultListId(), "Plan trip");
    addTask(getDefaultListId(), "Book flights", 1);

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write(" ");
    await delay();
    expect(lastFrame()).toContain("Complete all sub-items before completing this item.");

    stdin.write("j");
    await delay();

    expect(lastFrame()).not.toContain("Complete all sub-items before completing this item.");

    unmount();
  });

  it("opens on the board and tabs through the lists to Settings", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    expect(lastFrame()).toContain("Backlog (1)");
    expect(lastFrame()).toContain("#1 Buy milk");
    expect(lastFrame()).not.toContain("[ ] #1 Buy milk");

    stdin.write("\t"); // Board -> Todos
    await delay();
    expect(lastFrame()).toContain("[ ] #1 Buy milk");

    stdin.write("\t"); // Todos -> Settings
    await delay();

    expect(lastFrame()).toContain("Window width");
    expect(lastFrame()).toContain("Window height");

    unmount();
  });

  it("cycles backward through pages with Shift+Tab", async () => {
    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    stdin.write("\x1B[Z"); // Shift+Tab: Board wraps around to Settings
    await delay();

    expect(lastFrame()).toContain("Window width");

    unmount();
  });

  it("creates a new list with Ctrl+N and switches to it", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x0E"); // Ctrl+N
    await delay();
    stdin.write("Coding Todos");
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadLists().map((l) => l.name)).toEqual(["Todos", "Coding Todos"]);
    expect(lastFrame()).toContain("Coding Todos");
    expect(lastFrame()).toContain("No tasks yet. Press a to add one.");

    unmount();
  });

  it("cancels new-list creation with Escape", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x0E"); // Ctrl+N
    await delay();
    stdin.write("Abandoned");
    await delay();
    stdin.write("\x1B"); // Escape
    await delay();

    expect(loadLists().map((l) => l.name)).toEqual(["Todos"]);
    expect(lastFrame()).not.toContain("Abandoned");

    unmount();
  });

  it("renames the current list with r and reflects it in the sidebar", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("r");
    await delay();
    await backspace(stdin, 5); // remove "Todos"
    stdin.write("Personal");
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadLists()[0]?.name).toBe("Personal");
    expect(lastFrame()).toContain("Personal");
    expect(lastFrame()).not.toContain("Todos");

    unmount();
  });

  it("deletes the current list and its tasks with D after confirming, landing on the neighboring list", async () => {
    const other = createList("Other list");
    addTask(other.id, "Doomed task");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\t"); // Todos -> Other list
    await delay();
    stdin.write("D");
    await delay();

    expect(lastFrame()).toContain('Delete list "Other list" and its 1 task(s)? (y/n)');

    stdin.write("y");
    await delay();

    expect(loadLists().map((l) => l.name)).toEqual(["Todos"]);
    expect(loadTasks(other.id)).toEqual([]);
    expect(lastFrame()).not.toContain("Other list");
    expect(lastFrame()).not.toContain("Delete list");
    expect(lastFrame()).toContain("No tasks yet. Press a to add one.");

    unmount();
  });

  it("deletes a list from the sidebar with D without entering its content", async () => {
    createList("Other list");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("D");
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadLists().map((l) => l.name)).toEqual(["Other list"]);

    unmount();
  });

  it("keeps the list when the delete-list confirmation is declined", async () => {
    createList("Other list");
    addTask(getDefaultListId(), "Precious");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("D");
    await delay();
    stdin.write("n");
    await delay();

    expect(loadLists().map((l) => l.name)).toEqual(["Todos", "Other list"]);
    expect(loadTasks(getDefaultListId())).toHaveLength(1);
    expect(lastFrame()).not.toContain("Delete list");
    expect(lastFrame()).toContain("Precious");

    unmount();
  });

  it("refuses to delete the only list and shows a message", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("D");
    await delay();

    expect(lastFrame()).toContain("Can't delete the only list.");
    expect(lastFrame()).not.toContain("Delete list");
    expect(loadLists()).toHaveLength(1);

    unmount();
  });

  it("does not trigger list deletion with D while typing in add mode", async () => {
    createList("Other list");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("a");
    await delay();
    stdin.write("D");
    await delay();

    expect(loadLists()).toHaveLength(2);

    unmount();
  });

  it("stops content keys from responding after Left moves focus to the sidebar", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left arrow -> nav focus
    await delay();
    stdin.write(" "); // would toggle done if content still had focus
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.done).toBe(false);

    unmount();
  });

  it("restores content keys after Right moves focus back from the sidebar", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("\x1B[C"); // Right -> content focus
    await delay();
    stdin.write(" ");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.done).toBe(true);

    unmount();
  });

  it("keeps the content pane visible while the sidebar has focus", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();

    expect(lastFrame()).toContain("Buy milk");

    unmount();
  });

  it("cycles pages with Up/Down while the sidebar has focus, same as Tab", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("\x1B[B"); // Down -> Settings
    await delay();

    expect(lastFrame()).toContain("Window width");

    stdin.write("\x1B[A"); // Up -> back to Todos
    await delay();
    expect(lastFrame()).not.toContain("Window width");

    stdin.write("\x1B[A"); // Up -> Board
    await delay();
    expect(lastFrame()).toContain("Backlog (0)");

    unmount();
  });

  it("does not move the task selection with Up/Down while the sidebar has focus", async () => {
    addTask(getDefaultListId(), "Buy milk");
    addTask(getDefaultListId(), "Walk the dog");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("\x1B[B"); // Down (cycles to Settings, should not touch task selection)
    await delay();
    stdin.write("\x1B[A"); // Up (back to Todos)
    await delay();
    stdin.write("\x1B[C"); // Right -> content focus
    await delay();
    stdin.write(" "); // toggle whatever is still selected

    await delay();

    const tasks = loadTasks(getDefaultListId());
    expect(tasks.find((t) => t.text === "Buy milk")?.done).toBe(true);
    expect(tasks.find((t) => t.text === "Walk the dog")?.done).toBe(false);

    unmount();
  });

  it("renames a list from the sidebar without entering its content", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("r");
    await delay();
    await backspace(stdin, 5); // remove "Todos"
    stdin.write("Personal");
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadLists()[0]?.name).toBe("Personal");
    expect(lastFrame()).toContain("Personal");
    expect(lastFrame()).not.toContain("Todos");

    unmount();
  });

  it("cancels a sidebar rename with Escape and leaves the name unchanged", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("r");
    await delay();
    stdin.write("Discarded");
    await delay();
    stdin.write("\x1B"); // Escape
    await delay();

    expect(loadLists()[0]?.name).toBe("Todos");
    expect(lastFrame()).not.toContain("Discarded");

    unmount();
  });

  it("does nothing when r is pressed with the sidebar focused on Settings", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x1B[D"); // Left -> nav focus
    await delay();
    stdin.write("\x1B[B"); // Down -> Settings row
    await delay();
    stdin.write("r");
    await delay();

    expect(lastFrame()).not.toContain("Rename list:");
    expect(loadLists().map((l) => l.name)).toEqual(["Todos"]);

    unmount();
  });

  it("keeps each list's tasks and selection independent when switching with Tab", async () => {
    addTask(getDefaultListId(), "Default list task");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\x0E"); // Ctrl+N
    await delay();
    stdin.write("Second list");
    await delay();
    stdin.write("\r");
    await delay();

    expect(lastFrame()).not.toContain("Default list task");

    stdin.write("\t"); // Second list -> Settings
    await delay();
    stdin.write("\t"); // Settings -> Board
    await delay();
    stdin.write("\t"); // Board -> first list (Todos)
    await delay();

    expect(lastFrame()).toContain("Default list task");

    unmount();
  });

  it("does not switch pages with Tab while add-mode text entry is active", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("a");
    await delay();
    stdin.write("\t");
    await delay();

    expect(lastFrame()).not.toContain("Window width");

    unmount();
  });

  it("edits the selected task's text and saves with Enter", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    await backspace(stdin, 4); // remove "milk"
    stdin.write("eggs");
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.text).toBe("Buy eggs");

    unmount();
  });

  it("edits the selected task's text and saves via Tab to the Save button", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    await backspace(stdin, 4);
    stdin.write("eggs");
    await delay();
    stdin.write("\t"); // input -> description
    await delay();
    stdin.write("\t"); // description -> priority
    await delay();
    stdin.write("\t"); // priority -> save
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.text).toBe("Buy eggs");

    unmount();
  });

  it("discards edits when Escape is pressed", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    stdin.write("zzz");
    await delay();
    stdin.write("\x1B");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.text).toBe("Buy milk");

    unmount();
  });

  it("discards edits when tabbing to Cancel and pressing Enter", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    stdin.write("zzz");
    await delay();
    stdin.write("\t"); // input -> description
    await delay();
    stdin.write("\t"); // description -> priority
    await delay();
    stdin.write("\t"); // priority -> save
    await delay();
    stdin.write("\t"); // save -> cancel
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.text).toBe("Buy milk");

    unmount();
  });

  it("toggles the priority flag from the edit modal and saves it", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    stdin.write("\t"); // input -> description
    await delay();
    stdin.write("\t"); // description -> priority
    await delay();
    stdin.write(" "); // toggle priority on
    await delay();
    stdin.write("\t"); // priority -> save
    await delay();
    stdin.write("\r");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.priority).toBe(true);

    unmount();
  });

  it("does not switch pages with Tab while the edit modal is open", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    stdin.write("\t");
    await delay();

    expect(lastFrame()).not.toContain("Window width");

    unmount();
  });

  it("blocks saving an edit that clears all the task's text", async () => {
    addTask(getDefaultListId(), "Buy milk");

    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("e");
    await delay();
    await backspace(stdin, 8); // remove "Buy milk"
    stdin.write("\r");
    await delay();

    expect(loadTasks(getDefaultListId())[0]?.text).toBe("Buy milk");

    unmount();
  });

  it("saves an edited window width from the Settings page and applies it live", async () => {
    const { stdin, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\t"); // Todos -> Settings
    await delay();
    stdin.write("\r"); // start editing width
    await delay();
    stdin.write("100");
    await delay();
    stdin.write("\r"); // submit
    await delay();

    expect(loadSettings().width).toBe(100);

    unmount();
  });

  it("cycles the background from the Settings page and persists it", async () => {
    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("\t"); // Todos -> Settings
    await delay();
    stdin.write("\x1B[C"); // focus content
    await delay();
    for (let i = 0; i < 5; i++) {
      stdin.write("j"); // down to Background
      await delay();
    }
    expect(lastFrame()).toContain("Background: Terminal default");
    stdin.write(" ");
    await delay();

    expect(lastFrame()).toContain("Background: Black");
    expect(loadSettings().background).toBe("black");

    unmount();
  });

  it("shows a low-fidelity backdrop and a kitty warning when a background image is set", async () => {
    const file = path.join(process.env.HOME!, "bg.png");
    const png = new PNG({ width: 4, height: 4 });
    png.data.fill(200);
    fs.writeFileSync(file, PNG.sync.write(png));
    saveSettings({ backgroundImage: file });

    const { lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    expect(lastFrame()).toContain("▀");
    expect(lastFrame()).toContain("doesn't support kitty graphics");

    unmount();
  });

  it("warns instead of crashing when the background image can't be loaded", async () => {
    saveSettings({ backgroundImage: "/nonexistent/bg.png" });

    const { lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    expect(lastFrame()).toContain("Could not load background image");
    expect(lastFrame()).not.toContain("▀");

    unmount();
  });

  it("does not draw a half-block backdrop when kitty graphics are available", async () => {
    const file = path.join(process.env.HOME!, "bg.png");
    const png = new PNG({ width: 4, height: 4 });
    png.data.fill(200);
    fs.writeFileSync(file, PNG.sync.write(png));
    saveSettings({ backgroundImage: file });

    const { lastFrame, unmount } = render(<App graphics="kitty" />);
    await delay();

    expect(lastFrame()).not.toContain("▀");
    expect(lastFrame()).not.toContain("kitty graphics");

    unmount();
  });

  it("opens the snapshots modal with h and shows a seeded snapshot's date", async () => {
    addTask(getDefaultListId(), "Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("h");
    await delay();

    expect(lastFrame()).toContain("Daily Snapshots");
    expect(lastFrame()).toContain("2026-08-20");

    unmount();
  });

  it("closes the snapshots modal with Escape without changing the view", async () => {
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("\x1B"); // Escape
    await delay();

    expect(lastFrame()).not.toContain("Daily Snapshots");

    unmount();
  });

  it("views a selected snapshot read-only and shows the snapshot title instead of the progress bar", async () => {
    addTask(getDefaultListId(), "Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("\r"); // view the (only) snapshot
    await delay();

    expect(lastFrame()).toContain("Snapshot - 2026-08-20");
    expect(lastFrame()).not.toContain("Progress");
    expect(lastFrame()).toContain("Buy milk");

    // mutation keys must be inert while viewing a snapshot
    stdin.write(" ");
    await delay();
    expect(loadTasks(getDefaultListId())[0]?.done).toBe(false);

    unmount();
  });

  it("returns to the live view from a snapshot with Escape", async () => {
    addTask(getDefaultListId(), "Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("\r");
    await delay();
    stdin.write("\x1B"); // Escape back to live view
    await delay();

    expect(lastFrame()).toContain("Progress");
    expect(lastFrame()).not.toContain("Snapshot - 2026-08-20");

    unmount();
  });

  it("deletes a snapshot from the modal after confirming with y", async () => {
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("d");
    await delay();
    expect(lastFrame()).toContain("(y/n)");

    stdin.write("y");
    await delay();

    expect(listSnapshots()).toHaveLength(0);
    expect(lastFrame()).toContain("No snapshots yet.");

    unmount();
  });

  describe("status board", () => {
    it("t cycles the selected task through the columns and back to backlog", async () => {
      addTask(getDefaultListId(), "Buy milk");

      const { stdin, lastFrame, unmount } = render(<App initialPage={listPage()} />);
      await delay();

      expect(lastFrame()).toContain("[Backlog]");

      const seen: string[] = [];
      for (let i = 0; i < 4; i++) {
        stdin.write("t");
        await delay();
        seen.push(loadTasks(getDefaultListId())[0]!.status);
      }

      expect(seen).toEqual(["todo", "in-progress", "done", "backlog"]);

      unmount();
    });

    it("shows cards from every list in their columns, with sub-items as a checklist count", async () => {
      const other = createList("Other list");
      const parent = addTask(getDefaultListId(), "Buy milk");
      addTask(getDefaultListId(), "Check the date", parent.id);
      setStatus(addTask(other.id, "Write report", null, { description: "Q4 numbers" }).id, "in-progress");

      const { lastFrame, unmount } = render(<App />);
      await delay();

      const frame = lastFrame()!;
      expect(frame).toContain("Backlog (1)");
      expect(frame).toContain("In progress (1)");
      expect(frame).toContain("#1 Buy milk [0/1]");
      expect(frame).toContain("#3 Write report ☰");
      expect(frame).not.toContain("Check the date");

      unmount();
    });

    it("filters the board to one list with p", async () => {
      const other = createList("Other list");
      addTask(getDefaultListId(), "Buy milk");
      addTask(other.id, "Write report");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      expect(lastFrame()).toContain("List: all");
      stdin.write("p"); // Todos only
      await delay();
      expect(lastFrame()).toContain("List: Todos");
      expect(lastFrame()).toContain("Buy milk");
      expect(lastFrame()).not.toContain("Write report");

      stdin.write("p"); // Other list only
      await delay();
      expect(lastFrame()).not.toContain("Buy milk");
      expect(lastFrame()).toContain("Write report");

      unmount();
    });

    it("adds a card to the selected column with a", async () => {
      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("]"); // To-do column
      await delay();
      stdin.write("a");
      await delay();
      expect(lastFrame()).toContain("New card in To-do (list: Todos)");
      stdin.write("\t"); // Type (plain task) -> Title
      await delay();
      stdin.write("Plan sprint");
      await delay();
      stdin.write("\r");
      await delay();

      expect(loadTasks(getDefaultListId())).toMatchObject([{ text: "Plan sprint", status: "todo" }]);
      expect(lastFrame()).toContain("To-do (1)");

      unmount();
    });

    it("moves the selected card between columns with . and ,", async () => {
      addTask(getDefaultListId(), "Buy milk");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write(".");
      await delay();
      stdin.write(".");
      await delay();

      expect(loadTasks(getDefaultListId())[0]!.status).toBe("in-progress");
      expect(lastFrame()).toContain("In progress (1)");

      stdin.write(",");
      await delay();
      expect(loadTasks(getDefaultListId())[0]!.status).toBe("todo");

      unmount();
    });

    it("deletes the selected card with d after confirming", async () => {
      addTask(getDefaultListId(), "Buy milk");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("d");
      await delay();
      expect(lastFrame()).toContain('Delete "Buy milk"? (y/n)');
      stdin.write("y");
      await delay();

      expect(loadTasks(getDefaultListId())).toEqual([]);
      expect(lastFrame()).toContain("Backlog (0)");

      unmount();
    });

    it("moving a card into Done completes the task, and the list view reflects it", async () => {
      setStatus(addTask(getDefaultListId(), "Buy milk").id, "in-progress");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("]"); // select the In progress column
      await delay();
      stdin.write("]");
      await delay();
      stdin.write(".");
      await delay();

      expect(loadTasks(getDefaultListId())[0]).toMatchObject({ done: true, status: "done" });

      stdin.write("\t"); // Board -> Todos
      await delay();

      expect(lastFrame()).toContain("[x] #1 Buy milk");
      expect(lastFrame()).toContain("[Done]");

      unmount();
    });

    describe("card detail", () => {
      it("opens with enter to show the description and sub-items, and closes with esc", async () => {
        const parent = addTask(getDefaultListId(), "Fix login", null, { description: "Users get logged out." });
        addTask(getDefaultListId(), "Find the timeout", parent.id);

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r");
        await delay();

        const frame = lastFrame()!;
        expect(frame).toContain("#1 Fix login");
        expect(frame).toContain("Backlog · list: Todos");
        expect(frame).toContain("Users get logged out.");
        expect(frame).toContain("Sub-items (0/1)");
        expect(frame).toContain("[ ] #2 Find the timeout");

        stdin.write("\x1B");
        await delay();
        expect(lastFrame()).toContain("Backlog (1)");

        unmount();
      });

      it("toggles and adds sub-items from the checklist", async () => {
        const parent = addTask(getDefaultListId(), "Fix login");
        const child = addTask(getDefaultListId(), "Find the timeout", parent.id);

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r");
        await delay();
        stdin.write(" ");
        await delay();
        expect(getTask(child.id)?.done).toBe(true);
        expect(lastFrame()).toContain("Sub-items (1/1)");

        stdin.write("s");
        await delay();
        stdin.write("Write a test");
        await delay();
        stdin.write("\r");
        await delay();

        expect(loadSubTasks(parent.id).map((t) => t.text)).toEqual(["Find the timeout", "Write a test"]);
        expect(lastFrame()).toContain("Sub-items (1/2)");

        unmount();
      });

      it("edits the title and a multi-line description, saving with ctrl+s", async () => {
        addTask(getDefaultListId(), "Fix login");

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r"); // open the card
        await delay();
        stdin.write("e");
        await delay();
        stdin.write(" bug");
        await delay();
        stdin.write("\t"); // title -> description
        await delay();
        stdin.write("Logged out after idling.");
        await delay();
        stdin.write("\r"); // a line break, not a save
        await delay();
        stdin.write("Repro: wait 5m");
        await delay();
        stdin.write("\x13"); // Ctrl+S
        await delay();

        expect(getTask(1)).toMatchObject({
          text: "Fix login bug",
          description: "Logged out after idling.\nRepro: wait 5m",
        });
        // Back on the card, showing the new details.
        expect(lastFrame()).toContain("#1 Fix login bug");
        expect(lastFrame()).toContain("Repro: wait 5m");

        unmount();
      });

      it("moves the open card with . and deletes it with d", async () => {
        addTask(getDefaultListId(), "Fix login");

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r");
        await delay();
        stdin.write(".");
        await delay();
        expect(getTask(1)?.status).toBe("todo");
        expect(lastFrame()).toContain("To-do · list: Todos");

        stdin.write("d");
        await delay();
        stdin.write("y");
        await delay();

        expect(getTask(1)).toBeUndefined();
        expect(lastFrame()).toContain("To-do (0)");

        unmount();
      });
    });

    // Cards are created with a type (plain task, epic, story or issue) in the new-card form.
    describe("new card", () => {
      it("a opens the form; the type is picked with ←/→ and the card lands in the selected column", async () => {
        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("]"); // select To-do
        await delay();
        stdin.write("a");
        await delay();
        expect(lastFrame()).toContain("New card in To-do");

        stdin.write("\x1B[C"); // Right: task -> epic
        await delay();
        stdin.write("\r"); // Enter on the type row moves to the title
        await delay();
        stdin.write("Launch v2");
        await delay();
        stdin.write("\r");
        await delay();

        expect(loadBoardTasks()).toMatchObject([{ text: "Launch v2", type: "epic", status: "todo", parentId: null }]);
        expect(lastFrame()).not.toContain("New card in");
        expect(lastFrame()).toContain("#1 EPIC Launch v2");

        unmount();
      });

      it("makes a plain task by default, like the old add box", async () => {
        const { stdin, unmount } = render(<App />);
        await delay();

        stdin.write("a");
        await delay();
        stdin.write("\t"); // Type -> Title
        await delay();
        stdin.write("Buy milk");
        await delay();
        stdin.write("\r");
        await delay();

        expect(loadBoardTasks()).toMatchObject([{ text: "Buy milk", type: null, status: "backlog" }]);

        unmount();
      });

      it("with an epic selected, starts as a story under it, which shows as its own card and in the epic's detail", async () => {
        addCard({ text: "Launch v2", type: "epic", parentId: null, listId: getDefaultListId(), status: "backlog" });

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("a");
        await delay();
        expect(lastFrame()).toContain("‹ #1 Launch v2 ›");

        stdin.write("\t"); // Type -> Title
        await delay();
        stdin.write("Signup flow");
        await delay();
        stdin.write("\r");
        await delay();

        expect(loadBoardTasks()[1]).toMatchObject({ text: "Signup flow", type: "story", parentId: 1, status: "backlog" });
        // A story is a card in its column, not a checklist item on the epic's card.
        expect(lastFrame()).toContain("Backlog (2)");
        expect(lastFrame()).toContain("#2 STORY Signup");

        stdin.write("k"); // back to the epic
        await delay();
        stdin.write("\r"); // open it
        await delay();
        expect(lastFrame()).toContain("Stories (0/1)");
        expect(lastFrame()).toContain("Sub-items (0/0)");

        unmount();
      });

      it("keeps keys typed into the title out of the board and nav, and esc cancels", async () => {
        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("a");
        await delay();
        stdin.write("\t"); // Type -> Title
        await delay();
        stdin.write("q"); // would quit the board
        await delay();
        stdin.write("h"); // would open snapshots
        await delay();
        expect(lastFrame()).toContain("New card in Backlog");
        expect(lastFrame()).not.toContain("Snapshots");

        stdin.write("\x1B"); // Esc
        await delay();

        expect(lastFrame()).not.toContain("New card in");
        expect(loadBoardTasks()).toEqual([]);

        unmount();
      });
    });
  });
});
