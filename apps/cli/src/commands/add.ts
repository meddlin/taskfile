import { addTask } from "../store.js";

export function addItem(text: string, description?: string): void {
  const task = addTask(text, null, { description });
  console.log(`Added task #${task.id}: ${task.text}`);
}
