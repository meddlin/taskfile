import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PNG } from "pngjs";
import { render } from "ink-testing-library";
import { App } from "./App.js";
import { addCard, addTask, getDb, getTask, loadBoardTasks, loadSubTasks, setStatus, toggleTask, updateTask } from "../store.js";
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

// Sends keys one at a time, waiting for a render after each (like real keystrokes).
async function press(stdin: { write: (data: string) => void }, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    stdin.write(key);
    await delay();
  }
}

const LEFT = "\x1B[D";
const RIGHT = "\x1B[C";
const UP = "\x1B[A";
const DOWN = "\x1B[B";
const SHIFT_TAB = "\x1B[Z";

// Renders the board in a terminal of `rows` rows. The testing library's stdout has no height
// of its own, so give it one and announce it like a real resize.
async function renderBoard(rows: number) {
  const app = render(<App />);
  async function resize(nextRows: number): Promise<void> {
    Object.assign(app.stdout, { rows: nextRows });
    app.stdout.emit("resize");
    await delay();
  }
  await resize(rows);
  return { ...app, resize };
}

function task(text: string) {
  return loadBoardTasks().find((t) => t.text === text);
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

  it("opens on the board, with only Board and Settings in the sidebar", async () => {
    addTask("Buy milk");

    const { lastFrame, unmount } = render(<App />);
    await delay();

    const frame = lastFrame()!;
    expect(frame).toContain("Backlog (1)");
    expect(frame).toContain("#1 Buy milk");
    expect(frame).toContain("Settings");
    expect(frame).not.toContain("Todos");
    expect(frame).not.toContain("List:");

    unmount();
  });

  describe("page navigation", () => {
    it("switches between Board and Settings with Tab and Shift+Tab", async () => {
      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      await press(stdin, "\t");
      expect(lastFrame()).toContain("Window width");

      await press(stdin, "\t");
      expect(lastFrame()).not.toContain("Window width");

      await press(stdin, SHIFT_TAB);
      expect(lastFrame()).toContain("Window width");

      unmount();
    });

    it("cycles pages with Up/Down while the sidebar has focus, without touching the board", async () => {
      addTask("Buy milk");
      addTask("Walk the dog");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      await press(stdin, LEFT, DOWN);
      expect(lastFrame()).toContain("Window width");

      await press(stdin, UP);
      expect(lastFrame()).not.toContain("Window width");
      expect(lastFrame()).toContain("#1 Buy milk"); // the board stays visible while the sidebar has focus

      // Board keys are inert while the sidebar has focus...
      await press(stdin, ".");
      expect(task("Buy milk")?.status).toBe("backlog");

      // ...and work again once Right hands focus back, with the selection where it was.
      await press(stdin, RIGHT, ".");
      expect(task("Buy milk")?.status).toBe("todo");
      expect(task("Walk the dog")?.status).toBe("backlog");

      unmount();
    });
  });

  it("refuses to delete a card that still has sub-items, and clears the message on the next key", async () => {
    const parent = addTask("Plan trip");
    addTask("Book flights", parent.id);

    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    await press(stdin, "d");
    expect(lastFrame()).toContain("Delete all sub-items first.");
    expect(lastFrame()).not.toContain("(y/n)");

    await press(stdin, "j");
    expect(lastFrame()).not.toContain("Delete all sub-items first.");

    unmount();
  });

  describe("editing a card with e", () => {
    it("edits the selected card's text and saves with Enter", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
      await delay();

      stdin.write("e");
      await delay();
      await backspace(stdin, 4); // remove "milk"
      stdin.write("eggs");
      await delay();
      stdin.write("\r");
      await delay();

      expect(loadBoardTasks()[0]?.text).toBe("Buy eggs");

      unmount();
    });

    it("edits the selected card's text and saves via Tab to the Save button", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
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

      expect(loadBoardTasks()[0]?.text).toBe("Buy eggs");

      unmount();
    });

    it("discards edits when Escape is pressed", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
      await delay();

      stdin.write("e");
      await delay();
      stdin.write("zzz");
      await delay();
      stdin.write("\x1B");
      await delay();

      expect(loadBoardTasks()[0]?.text).toBe("Buy milk");

      unmount();
    });

    it("discards edits when tabbing to Cancel and pressing Enter", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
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

      expect(loadBoardTasks()[0]?.text).toBe("Buy milk");

      unmount();
    });

    it("toggles the priority flag from the edit modal and saves it", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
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

      expect(loadBoardTasks()[0]?.priority).toBe(true);

      unmount();
    });

    it("does not switch pages with Tab while the edit modal is open", async () => {
      addTask("Buy milk");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("e");
      await delay();
      stdin.write("\t");
      await delay();

      expect(lastFrame()).not.toContain("Window width");

      unmount();
    });

    it("blocks saving an edit that clears all the task's text", async () => {
      addTask("Buy milk");

      const { stdin, unmount } = render(<App />);
      await delay();

      stdin.write("e");
      await delay();
      await backspace(stdin, 8); // remove "Buy milk"
      stdin.write("\r");
      await delay();

      expect(loadBoardTasks()[0]?.text).toBe("Buy milk");

      unmount();
    });

  });

  it("saves an edited window width from the Settings page and applies it live", async () => {
    const { stdin, unmount } = render(<App />);
    await delay();

    stdin.write("\t"); // Board -> Settings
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
    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    stdin.write("\t"); // Board -> Settings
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

    const { lastFrame, unmount } = render(<App />);
    await delay();

    expect(lastFrame()).toContain("▀");
    expect(lastFrame()).toContain("doesn't support kitty graphics");

    unmount();
  });

  it("warns instead of crashing when the background image can't be loaded", async () => {
    saveSettings({ backgroundImage: "/nonexistent/bg.png" });

    const { lastFrame, unmount } = render(<App />);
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
    addTask("Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    stdin.write("h");
    await delay();

    expect(lastFrame()).toContain("Daily Snapshots");
    expect(lastFrame()).toContain("2026-08-20");

    unmount();
  });

  it("closes the snapshots modal with Escape without changing the view", async () => {
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("\x1B"); // Escape
    await delay();

    expect(lastFrame()).not.toContain("Daily Snapshots");

    unmount();
  });

  it("views a selected snapshot read-only and shows the snapshot title instead of the progress bar", async () => {
    addTask("Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App />);
    await delay();

    stdin.write("h");
    await delay();
    stdin.write("\r"); // view the (only) snapshot
    await delay();

    expect(lastFrame()).toContain("Snapshot - 2026-08-20");
    expect(lastFrame()).not.toContain("Progress");
    expect(lastFrame()).toContain("Buy milk");

    // board keys must be inert while viewing a snapshot
    stdin.write(".");
    await delay();
    expect(loadBoardTasks()[0]?.status).toBe("backlog");

    unmount();
  });

  it("returns to the live view from a snapshot with Escape", async () => {
    addTask("Buy milk");
    captureSnapshot("2026-08-20");

    const { stdin, lastFrame, unmount } = render(<App />);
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

    const { stdin, lastFrame, unmount } = render(<App />);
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
    it("shows cards from every list an older database has", async () => {
      getDb().prepare("INSERT INTO lists (name, createdAt) VALUES ('Work', '')").run();
      addTask("Buy milk");
      getDb().prepare("INSERT INTO tasks (text, done, createdAt, listId, status) VALUES ('Write report', 0, '', 2, 'todo')").run();

      const { lastFrame, unmount } = render(<App />);
      await delay();

      expect(lastFrame()).toContain("#1 Buy milk");
      expect(lastFrame()).toContain("#2 Write report");

      unmount();
    });

    it("shows cards in their columns, with sub-items as a checklist count", async () => {
      const parent = addTask("Buy milk");
      addTask("Check the date", parent.id);
      setStatus(addTask("Write report", null, { description: "Q4 numbers" }).id, "in-progress");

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

    it("adds a card to the selected column with a", async () => {
      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("]"); // To-do column
      await delay();
      stdin.write("a");
      await delay();
      expect(lastFrame()).toContain("New card in To-do");
      stdin.write("\t"); // Type (plain task) -> Title
      await delay();
      stdin.write("Plan sprint");
      await delay();
      stdin.write("\r");
      await delay();

      expect(loadBoardTasks()).toMatchObject([{ text: "Plan sprint", status: "todo" }]);
      expect(lastFrame()).toContain("To-do (1)");

      unmount();
    });

    it("moves the selected card between columns with . and ,", async () => {
      addTask("Buy milk");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write(".");
      await delay();
      stdin.write(".");
      await delay();

      expect(loadBoardTasks()[0]!.status).toBe("in-progress");
      expect(lastFrame()).toContain("In progress (1)");

      stdin.write(",");
      await delay();
      expect(loadBoardTasks()[0]!.status).toBe("todo");

      unmount();
    });

    it("deletes the selected card with d after confirming", async () => {
      addTask("Buy milk");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("d");
      await delay();
      expect(lastFrame()).toContain('Delete "Buy milk"? (y/n)');
      stdin.write("y");
      await delay();

      expect(loadBoardTasks()).toEqual([]);
      expect(lastFrame()).toContain("Backlog (0)");

      unmount();
    });

    it("moving a card into Done completes the task and strikes it through", async () => {
      setStatus(addTask("Buy milk").id, "in-progress");

      const { stdin, lastFrame, unmount } = render(<App />);
      await delay();

      stdin.write("]"); // select the In progress column
      await delay();
      stdin.write("]");
      await delay();
      stdin.write(".");
      await delay();

      expect(loadBoardTasks()[0]).toMatchObject({ done: true, status: "done" });
      expect(lastFrame()).toContain("Done (1)");
      expect(lastFrame()).toContain("Progress 100 %");

      unmount();
    });

    describe("columns longer than the frame", () => {
      function addCards(count: number): void {
        for (let i = 1; i <= count; i++) addTask(`Card ${i}.`);
      }

      it("scrolls to the last card, counting what is hidden above and below", async () => {
        addCards(20);
        setStatus(addTask("Short").id, "todo");

        const { stdin, lastFrame, unmount } = await renderBoard(24);
        expect(lastFrame()).toContain("Backlog (20)");
        expect(lastFrame()).toContain("#1 Card 1.");
        expect(lastFrame()).not.toContain("Card 20.");
        expect(lastFrame()).toMatch(/↓\d+ more/);
        expect(lastFrame()!.match(/more/g)).toHaveLength(1); // none under the short column

        await press(stdin, ...Array<string>(10).fill("j"));
        expect(lastFrame()).toContain("#11 Card 11.");
        expect(lastFrame()).toMatch(/↑\d+ ↓\d+ more/);

        await press(stdin, ...Array<string>(9).fill("j"));
        expect(lastFrame()).toContain("#20 Card 20.");
        expect(lastFrame()).not.toContain("#1 Card 1.");
        expect(lastFrame()).toMatch(/↑\d+ more/);
        expect(lastFrame()).toContain("Backlog (20)");

        unmount();
      });

      it("keeps the selected card in view when the terminal shrinks and when the new-card form opens", async () => {
        addCards(20);

        const { stdin, lastFrame, resize, unmount } = await renderBoard(40);
        await press(stdin, ...Array<string>(12).fill("j"));
        expect(lastFrame()).not.toContain("more"); // everything fits

        await resize(24);
        expect(lastFrame()).toContain("#13 Card 13.");
        expect(lastFrame()).toMatch(/↑\d+ ↓\d+ more/);

        await press(stdin, "a");
        expect(lastFrame()).toContain("New card in Backlog");
        expect(lastFrame()).toContain("#13 Card 13.");
        expect(lastFrame()).toMatch(/↑\d+ ↓\d+ more/);

        unmount();
      });

      it("follows a new card to the end of a long column, and stays filled after deleting it", async () => {
        addCards(20);

        const { stdin, lastFrame, unmount } = await renderBoard(24);
        await press(stdin, "a", "\t", "Newest.", "\r");
        expect(lastFrame()).toContain("Backlog (21)");
        expect(lastFrame()).toContain("#21 Newest.");

        await press(stdin, "d", "y");
        expect(lastFrame()).toContain("Backlog (20)");
        expect(lastFrame()).not.toContain("Newest.");
        expect(lastFrame()).toContain("#20 Card 20.");
        expect(lastFrame()).toMatch(/↑\d+ more/);

        unmount();
      });
    });

    describe("card detail", () => {
      it("opens with enter to show the description and sub-items, and closes with esc", async () => {
        const parent = addTask("Fix login", null, { description: "Users get logged out." });
        addTask("Find the timeout", parent.id);

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r");
        await delay();

        const frame = lastFrame()!;
        expect(frame).toContain("#1 Fix login");
        expect(frame).toContain("Backlog");
        expect(frame).not.toContain("list:");
        expect(frame).toContain("Users get logged out.");
        expect(frame).toContain("Sub-items (0/1)");
        expect(frame).toContain("[ ] #2 Find the timeout");

        stdin.write("\x1B");
        await delay();
        expect(lastFrame()).toContain("Backlog (1)");

        unmount();
      });

      it("toggles and adds sub-items from the checklist", async () => {
        const parent = addTask("Fix login");
        const child = addTask("Find the timeout", parent.id);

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
        addTask("Fix login");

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
        addTask("Fix login");

        const { stdin, lastFrame, unmount } = render(<App />);
        await delay();

        stdin.write("\r");
        await delay();
        stdin.write(".");
        await delay();
        expect(getTask(1)?.status).toBe("todo");
        expect(lastFrame()).toContain("To-do");

        stdin.write("d");
        await delay();
        stdin.write("y");
        await delay();

        expect(getTask(1)).toBeUndefined();
        expect(lastFrame()).toContain("To-do (0)");

        unmount();
      });

      describe("taller than the frame", () => {
        const LONG_DESCRIPTION = Array.from({ length: 14 }, (_, i) => `Line ${i + 1}.`).join("\n");

        function addItems(parentId: number, count: number): void {
          for (let i = 1; i <= count; i++) addTask(`Item ${i}.`, parentId);
        }

        // The frame's own rows are the first to be squashed when the card overflows.
        function expectIntact(frame: string, ...lines: string[]): void {
          const rows = frame.split("\n").map((row) => row.split("│")[2]?.trim());
          expect(frame).toContain("Taskfile");
          for (const line of lines) expect(rows).toContain(line);
        }

        it("scrolls to the selected sub-item, also after a resize, counting what is hidden", async () => {
          addItems(addTask("Parent").id, 20);

          const { stdin, lastFrame, resize, unmount } = await renderBoard(24);
          await press(stdin, "\r");
          expectIntact(lastFrame()!, "#1 Parent", "Backlog", "Sub-items (0/20)", "[ ] #2 Item 1.", "[ ] #3 Item 2.");
          expect(lastFrame()).toMatch(/ ↓\d+ more/);

          await press(stdin, ...Array<string>(14).fill("j"));
          expectIntact(lastFrame()!, "#1 Parent", "Backlog", "Sub-items (0/20)", "[ ] #16 Item 15.");
          expect(lastFrame()).toMatch(/↑\d+ ↓\d+ more/);

          await resize(18);
          expectIntact(lastFrame()!, "#1 Parent", "Backlog", "Sub-items (0/20)", "[ ] #16 Item 15.");

          await resize(60);
          expectIntact(lastFrame()!, "[ ] #2 Item 1.", "[ ] #16 Item 15.", "[ ] #21 Item 20.");
          expect(lastFrame()).not.toContain("more");

          unmount();
        });

        it("keeps every heading and the selection with a long description, many stories and a prompt open", async () => {
          const epic = addCard({ text: "Launch", type: "epic", parentId: null, status: "backlog" });
          if (epic.status !== "ok") throw new Error("could not add the epic");
          updateTask(epic.task.id, "Launch", LONG_DESCRIPTION);
          for (let i = 1; i <= 12; i++) {
            addCard({ text: `Story ${i}.`, type: "story", parentId: epic.task.id, status: "backlog" });
          }
          addItems(epic.task.id, 15);
          const intact = ["#1 Launch", "epic · Backlog", "Line 1.", "Stories (0/12)", "Sub-items (0/15)", "[ ] #21 Item 8."];

          const { stdin, lastFrame, unmount } = await renderBoard(24);
          await press(stdin, "\r", ...Array<string>(7).fill("j"));
          expectIntact(lastFrame()!, ...intact);
          expect(lastFrame()!.match(/more/g)).toHaveLength(3); // description, stories and sub-items

          await press(stdin, "x");
          expectIntact(lastFrame()!, ...intact, 'Delete "Item 8."? (y/n)');

          await press(stdin, "n", "s");
          expectIntact(lastFrame()!, ...intact, "New sub-item:");

          await press(stdin, "Newest.", "\r");
          expectIntact(lastFrame()!, "#1 Launch", "Stories (0/12)", "Sub-items (0/16)", "[ ] #29 Newest.");

          unmount();
        });

        it("wraps long sub-items while the card fits, with the prompt right under them", async () => {
          const parent = addTask("Parent");
          addTask(`${"word ".repeat(15)}end.`, parent.id);

          const { stdin, lastFrame, unmount } = await renderBoard(24);
          await press(stdin, "\r", "s");
          const rows = lastFrame()!.split("\n").map((row) => row.split("│")[2]?.trim());
          const lastItemRow = rows.findIndex((row) => row?.endsWith("end."));
          expect(rows[lastItemRow - 1]).toMatch(/^\[ \] #2 word/);
          expect(rows[lastItemRow + 1]).toBe("New sub-item:");

          unmount();
        });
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
        addCard({ text: "Launch v2", type: "epic", parentId: null, status: "backlog" });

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