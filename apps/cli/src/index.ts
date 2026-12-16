#!/usr/bin/env node

process.removeAllListeners("warning");
process.on("warning", (warning) => {
  if (warning.name === "ExperimentalWarning" && /SQLite/i.test(warning.message)) {
    return;
  }
  console.warn(warning);
});

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { addItem } from "./commands/add.js";
import { removeItem } from "./commands/remove.js";
import { listItems } from "./commands/list.js";
import { setItemStatus } from "./commands/status.js";
import { showBoard } from "./commands/board.js";
import { showItem } from "./commands/show.js";
import { editItem } from "./commands/edit.js";
import { runTui } from "./tui/index.js";

const packageDir = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(join(packageDir, "../package.json"), "utf8")) as {
  version: string;
};

const program = new Command();

program.name("taskfile").description("A personal work tracker with a Kanban board").version(version);

program
  .command("add <title...>")
  .description("Add a new task to the board's backlog")
  .option("-d, --description <text>", "longer details about the task")
  .action((title: string[], options: { description?: string }) => {
    addItem(title.join(" "), options.description);
  });

program
  .command("show <id>")
  .description("Show a task's details: status, description and sub-items")
  .action((id: string) => {
    showItem(Number(id));
  });

program
  .command("edit <id>")
  .description("Change a task's title or description")
  .option("-t, --title <text>", "new title")
  .option("-d, --description <text>", "new description (an empty string clears it)")
  .action((id: string, options: { title?: string; description?: string }) => {
    editItem(Number(id), options);
  });

program
  .command("remove <id>")
  .description("Remove a task by id")
  .action((id: string) => {
    removeItem(Number(id));
  });

program
  .command("list")
  .description("List all tasks")
  .action(() => {
    listItems();
  });

program
  .command("status <id> <status>")
  .description("Move a task to a board column: backlog, todo, in-progress or done")
  .action((id: string, status: string) => {
    setItemStatus(Number(id), status);
  });

program
  .command("board")
  .description("Show the Kanban-style status board")
  .action(() => {
    showBoard();
  });

program
  .command("tui", { isDefault: true, hidden: true })
  .description("Launch the interactive TUI")
  .action(async () => {
    if (!process.stdin.isTTY) {
      program.help();
      return;
    }
    await runTui();
  });

await program.parseAsync();
