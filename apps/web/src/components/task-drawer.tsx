import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { cn } from "~/lib/utils";
import { STATUS_LABELS, TASK_STATUSES } from "~/server/board";
import {
  addSubTask,
  removeTask,
  setTaskPriority,
  setTaskStatus,
  toggleTask,
  updateTask,
  type ActionResult,
} from "~/server/functions";
import type { Task } from "~/server/store";

// The card detail panel: edit a task's title and description, move it between columns and work
// through its sub-items. Text edits save when a field loses focus, on Ctrl/Cmd+Enter, and on close.
// The parent keys it by task id, so the fields start fresh for each card.
export function TaskDrawer({
  task,
  subTasks,
  listName,
  onClose,
}: {
  task: Task;
  subTasks: Task[];
  listName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(task.text);
  const [description, setDescription] = useState(task.description);
  const [subTaskText, setSubTaskText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const dirty = title.trim() !== task.text || description.trim() !== task.description;

  async function run(action: Promise<ActionResult>): Promise<ActionResult> {
    const result = await action;
    setError(result.error ?? null);
    await router.invalidate();
    return result;
  }

  async function save(): Promise<boolean> {
    if (!dirty) return true;
    const result = await run(updateTask({ data: { id: task.id, text: title, description } }));
    return !result.error;
  }

  async function close() {
    if (await save()) onClose();
  }

  async function onAddSubTask(e: FormEvent) {
    e.preventDefault();
    const result = await run(addSubTask({ data: { parentId: task.id, text: subTaskText } }));
    if (!result.error) setSubTaskText("");
  }

  async function deleteTask() {
    const result = await run(removeTask({ data: { id: task.id } }));
    setConfirmDelete(false);
    if (!result.error) onClose();
  }

  // Take focus on open so keyboard users land in the panel, not on the board behind it.
  useEffect(() => {
    panel.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        void close();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void save();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const doneCount = subTasks.filter((t) => t.done).length;

  return (
    <>
      <div aria-hidden onClick={() => void close()} className="animate-fade-in fixed inset-0 z-10 bg-foreground/20" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Task #${task.id}`}
        tabIndex={-1}
        className="animate-fade-in fixed inset-y-0 right-0 z-20 flex w-full max-w-xl flex-col gap-5 overflow-y-auto border-l border-border bg-background px-5 py-6 outline-none sm:px-8"
      >
        <header className="flex items-baseline justify-between gap-4 text-muted-foreground">
          <span>
            #{task.id} · {listName}
          </span>
          <button
            type="button"
            onClick={() => void close()}
            className="cursor-pointer transition-colors duration-150 hover:text-accent"
          >
            [esc] close
          </button>
        </header>

        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">title</span>
          <input
            aria-label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
            className="border-b border-border bg-transparent py-1 text-base font-bold caret-accent outline-none transition-colors duration-150 focus:border-accent"
          />
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">status</span>
          <div role="group" aria-label="Status" className="flex flex-wrap gap-x-3 gap-y-1">
            {TASK_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={task.status === status}
                onClick={() => void run(setTaskStatus({ data: { id: task.id, status } }))}
                className={cn(
                  "cursor-pointer border-b border-transparent py-0.5 transition-colors duration-150 hover:text-foreground",
                  task.status === status ? "border-accent text-accent" : "text-muted-foreground",
                )}
              >
                {STATUS_LABELS[status].toLowerCase()}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={task.priority}
              onClick={() => void run(setTaskPriority({ data: { id: task.id, priority: !task.priority } }))}
              className={cn(
                "ml-auto cursor-pointer py-0.5 transition-colors duration-150 hover:text-accent",
                task.priority ? "text-accent" : "text-muted-foreground",
              )}
            >
              [{task.priority ? "★" : " "}] priority
            </button>
          </div>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">description</span>
          <textarea
            aria-label="Description"
            placeholder="add details, links, acceptance criteria…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => void save()}
            rows={8}
            className="field-sizing-content min-h-40 resize-y border border-border bg-transparent p-2 leading-relaxed caret-accent outline-none transition-colors duration-150 placeholder:text-muted-foreground focus:border-accent"
          />
          <span className="text-muted-foreground">
            {dirty ? "unsaved · saves when you leave the field or press ⌘/ctrl+enter" : "saved"}
          </span>
        </label>

        {error && (
          <p role="alert" className="animate-fade-in text-destructive">
            error: {error}
          </p>
        )}

        <section aria-label="Sub-items" className="flex flex-col gap-1">
          <h2 className="flex justify-between border-b border-border pb-1 text-muted-foreground">
            <span>sub-items</span>
            <span>
              {doneCount}/{subTasks.length}
            </span>
          </h2>
          <ul className="flex flex-col">
            {subTasks.map((sub) => (
              <li key={sub.id} className="group flex items-center gap-2 px-1 py-1 hover:bg-highlight">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={sub.done}
                  aria-label={`Mark "${sub.text}" ${sub.done ? "not done" : "done"}`}
                  onClick={() => void run(toggleTask({ data: { id: sub.id } }))}
                  className={cn("cursor-pointer", sub.done ? "text-accent" : "text-muted-foreground")}
                >
                  {sub.done ? "[x]" : "[ ]"}
                </button>
                <span className={cn("flex-1 break-words", sub.done && "text-muted-foreground line-through")}>{sub.text}</span>
                <button
                  type="button"
                  aria-label={`Delete "${sub.text}"`}
                  onClick={() => void run(removeTask({ data: { id: sub.id } }))}
                  className="cursor-pointer text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                >
                  [d]
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={onAddSubTask} className="flex items-center gap-2 px-1 py-1">
            <span aria-hidden className="text-accent">
              +
            </span>
            <input
              aria-label="New sub-item"
              placeholder="add a sub-item…"
              autoComplete="off"
              value={subTaskText}
              onChange={(e) => setSubTaskText(e.target.value)}
              className="min-w-0 flex-1 bg-transparent caret-accent outline-none placeholder:text-muted-foreground"
            />
          </form>
        </section>

        <footer className="mt-auto flex items-center justify-between gap-4 pt-4 text-muted-foreground">
          <span>created {new Date(task.createdAt).toLocaleDateString()}</span>
          {confirmDelete ? (
            <span className="animate-fade-in flex items-center gap-2 text-destructive">
              delete this task?
              <button type="button" onClick={() => void deleteTask()} className="cursor-pointer underline">
                y
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="cursor-pointer underline">
                n
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="cursor-pointer transition-colors duration-150 hover:text-destructive"
            >
              [delete task]
            </button>
          )}
        </footer>
      </div>
    </>
  );
}
