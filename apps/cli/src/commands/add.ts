import { addTask, getDefaultListId } from "../store.js";

export function addItem(text: string, description?: string): void {
  const task = addTask(getDefaultListId(), text, null, { description });
  console.log(`Added task #${task.id}: ${task.text}`);
}
