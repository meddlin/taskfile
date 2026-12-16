import { getTask, updateTask } from "../store.js";

// Changes a task's title and/or description; whichever isn't given stays as it is.
export function editItem(id: number, changes: { title?: string; description?: string }): void {
  if (changes.title === undefined && changes.description === undefined) {
    console.error("Nothing to change. Pass --title and/or --description.");
    process.exitCode = 1;
    return;
  }

  const task = getTask(id);
  if (!task) {
    console.error(`No task found with id #${id}`);
    process.exitCode = 1;
    return;
  }

  const result = updateTask(id, changes.title ?? task.text, changes.description);
  if (result.status !== "ok") {
    console.error(result.status === "blocked" ? result.reason : `No task found with id #${id}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Updated task #${result.task.id}: ${result.task.text}`);
}
