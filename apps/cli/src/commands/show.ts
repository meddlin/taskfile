import { STATUS_LABELS } from "../board.js";
import { getTask, loadLists, loadSubTasks } from "../store.js";

// Prints one task in full: title, where it sits, its description and its sub-items.
export function showItem(id: number): void {
  const task = getTask(id);

  if (!task) {
    console.error(`No task found with id #${id}`);
    process.exitCode = 1;
    return;
  }

  const list = loadLists().find((candidate) => candidate.id === task.listId);
  console.log(`#${task.id} ${task.text}${task.priority ? " ★" : ""}`);
  console.log(`Status: ${STATUS_LABELS[task.status]} · List: ${list?.name ?? "?"}`);
  if (task.parentId !== null) {
    console.log(`Sub-item of #${task.parentId}`);
  }
  console.log("");
  console.log(task.description.length > 0 ? task.description : "(no description)");

  const subTasks = loadSubTasks(task.id);
  if (subTasks.length > 0) {
    console.log("");
    console.log(`Sub-items (${subTasks.filter((subTask) => subTask.done).length}/${subTasks.length}):`);
    for (const subTask of subTasks) {
      console.log(`  ${subTask.done ? "[x]" : "[ ]"} #${subTask.id} ${subTask.text}`);
    }
  }
}
