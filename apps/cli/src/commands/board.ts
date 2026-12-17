import { STATUS_LABELS, TASK_STATUSES, groupByStatus, subTaskProgress } from "../board.js";
import { labelTask } from "../hierarchy.js";
import { loadBoardTasks } from "../store.js";

export function showBoard(): void {
  const tasks = loadBoardTasks();

  if (tasks.length === 0) {
    console.log("The board is empty. Add a task with `taskfile add <title>`.");
    return;
  }

  const columns = groupByStatus(tasks);
  TASK_STATUSES.forEach((status, index) => {
    if (index > 0) console.log("");
    console.log(`${STATUS_LABELS[status].toUpperCase()} (${columns[status].length})`);
    for (const task of columns[status]) {
      const { done, total } = subTaskProgress(tasks, task.id);
      console.log(`  #${task.id} ${labelTask(task)}${total > 0 ? ` [${done}/${total}]` : ""}`);
    }
  });
}
