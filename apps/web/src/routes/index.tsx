import { startTransition, useEffect, useOptimistic, useRef, useState, type FormEvent } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { PageNav } from "~/components/PageNav";
import { TaskDrawer } from "~/components/task-drawer";
import { TypeBadge } from "~/components/type-badge";
import { playCardDrop } from "~/lib/sound";
import { cn } from "~/lib/utils";
import {
  STATUS_LABELS,
  TASK_STATUSES,
  addTargetList,
  groupByStatus,
  stepStatus,
  subTaskProgress,
  type TaskStatus,
} from "~/server/board";
import { addCard, addTask, getStatusBoard, setTaskStatus, type ActionResult } from "~/server/functions";
import { PARENT_TYPE, TASK_TYPES, isCard, isChecklistItemOf, type TaskType } from "~/server/hierarchy";
import type { Task } from "~/server/store";

// ?list= filters the board to one list; ?task= opens that card's detail drawer (so it can be linked).
interface BoardSearch {
  list?: number;
  task?: number;
}

function positiveInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): BoardSearch => {
    const result: BoardSearch = {};
    const list = positiveInt(search.list);
    const task = positiveInt(search.task);
    if (list !== undefined) result.list = list;
    if (task !== undefined) result.task = task;
    return result;
  },
  loader: () => getStatusBoard(),
  component: BoardPage,
});

interface Change {
  id: number;
  status: TaskStatus;
}

// Applies a column move straight away; the done checkbox follows the done column like on the server.
function applyChange(tasks: Task[], { id, status }: Change): Task[] {
  return tasks.map((t) => (t.id === id ? { ...t, status, done: status === "done" } : t));
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
  );
}

function BoardPage() {
  const { lists, tasks: serverTasks } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const [tasks, change] = useOptimistic(serverTasks, applyChange);
  const [error, setError] = useState<string | null>(null);
  const [col, setCol] = useState(0);
  const [row, setRow] = useState(0);
  const [text, setText] = useState("");
  // The list new cards go into while the board shows every list (kept between cards).
  const [pickedListId, setPickedListId] = useState<number | undefined>(undefined);
  // What kind of card the add box makes: a plain task, or an epic, story or issue. Stories and
  // issues can be put under an epic or story; the card then joins its parent's list. Both are kept
  // between cards, so several issues can be added under one story in a row.
  const [cardType, setCardType] = useState<TaskType | "task">("task");
  const [cardParentId, setCardParentId] = useState<number | null>(null);
  const addInput = useRef<HTMLInputElement>(null);
  // Drag and drop: the card being dragged and the column it is currently over.
  const [dragId, setDragId] = useState<number | null>(null);
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null);

  // A filter naming a list that no longer exists shows everything.
  const listFilter = lists.some((l) => l.id === search.list) ? search.list : undefined;
  const shown = listFilter === undefined ? tasks : tasks.filter((t) => t.listId === listFilter);
  const columns = groupByStatus(shown);
  const listName = (id: number) => lists.find((l) => l.id === id)?.name ?? "?";
  const column = columns[TASK_STATUSES[col]!];
  const cursor = Math.min(row, Math.max(column.length - 1, 0));
  const current = column[cursor];
  const openTask = search.task === undefined ? undefined : tasks.find((t) => t.id === search.task && isCard(t));
  const addListId = addTargetList(lists, listFilter, pickedListId);
  const addStatus = TASK_STATUSES[col]!;
  const cardCount = shown.filter(isCard).length;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const parentType = cardType === "task" ? null : PARENT_TYPE[cardType];
  // Parents come from the lists in view, so a new child card doesn't vanish behind the filter.
  const parentOptions = parentType === null ? [] : shown.filter((t) => t.type === parentType);
  const addParent = parentOptions.find((t) => t.id === cardParentId);

  function pickType(type: TaskType | "task") {
    setCardType(type);
    // A parent chosen for another type no longer fits.
    if (type === "task" || byId.get(cardParentId ?? -1)?.type !== PARENT_TYPE[type]) setCardParentId(null);
  }

  function setSearch(update: (prev: BoardSearch) => BoardSearch) {
    void navigate({ search: update });
  }

  function open(task: Task) {
    setSearch((prev) => ({ ...prev, task: task.id }));
  }

  function closeDrawer() {
    setSearch(({ task: _task, ...rest }) => rest);
  }

  function filterTo(listId: number | undefined) {
    setRow(0);
    setSearch(({ list: _list, ...rest }) => (listId === undefined ? rest : { ...rest, list: listId }));
  }

  function move(task: Task, status: TaskStatus) {
    if (status === task.status) return;
    // Follow the card to its new column, landing where it sorts (columns are in creation order).
    setCol(TASK_STATUSES.indexOf(status));
    setRow(columns[status].filter((t) => t.id < task.id).length);
    playCardDrop();
    startTransition(async () => {
      change({ id: task.id, status });
      const result: ActionResult = await setTaskStatus({ data: { id: task.id, status } });
      setError(result.error ?? null);
      await router.invalidate();
    });
  }

  // A column's add button: point the add box at that column and put the cursor in it. This is the
  // way to reach an empty column with the mouse, since hovering a card is what selects a column.
  function addTo(status: TaskStatus) {
    setCol(TASK_STATUSES.indexOf(status));
    setRow(0);
    addInput.current?.focus();
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    // Clear the field straight away so the next title can be typed while this one saves; put the
    // text back if it was refused.
    const title = text;
    setText("");
    const result =
      cardType === "task"
        ? await addTask({ data: { listId: addListId, text: title, status: addStatus } })
        : await addCard({
            data: { text: title, type: cardType, parentId: addParent?.id ?? null, listId: addListId, status: addStatus },
          });
    setError(result.error ?? null);
    if (result.error) {
      setText((current) => current || title);
      return;
    }
    await router.invalidate();
    setRow(column.length); // the new card is the newest, so it sorts last
  }

  // Keyboard layer, mirroring the TUI's board page. The drawer handles its own keys while open.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || openTask) return;
      if (isTyping(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      switch (e.key) {
        case "j":
        case "ArrowDown":
          setRow(Math.min(cursor + 1, column.length - 1));
          break;
        case "k":
        case "ArrowUp":
          setRow(Math.max(cursor - 1, 0));
          break;
        case "[":
        case "h":
        case "ArrowLeft":
          setCol(Math.max(col - 1, 0));
          setRow(0);
          break;
        case "]":
        case "l":
        case "ArrowRight":
          setCol(Math.min(col + 1, TASK_STATUSES.length - 1));
          setRow(0);
          break;
        case ",":
          if (current) move(current, stepStatus(current.status, -1, false));
          break;
        case ".":
          if (current) move(current, stepStatus(current.status, 1, false));
          break;
        case "Enter":
        case "o":
          if (!current || (e.target as HTMLElement).tagName === "BUTTON") return;
          open(current);
          break;
        case "a":
        case "/":
          addInput.current?.focus();
          break;
        case "p": {
          const options = [undefined, ...lists.map((l) => l.id)];
          filterTo(options[(options.indexOf(listFilter) + 1) % options.length]);
          break;
        }
        default:
          return;
      }
      e.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-5 px-4 py-6 sm:px-8 sm:py-10">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="font-bold">
          <span className="text-accent">$</span> taskfile
          <span aria-hidden className="animate-blink ml-1 inline-block h-[1em] w-[0.6em] translate-y-[0.15em] bg-accent" />
        </h1>
        <PageNav />
      </header>

      <nav aria-label="Filter by list" className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-muted-foreground">list:</span>
        {[undefined, ...lists.map((l) => l.id)].map((id) => (
          <button
            key={id ?? "all"}
            type="button"
            aria-pressed={listFilter === id}
            onClick={() => filterTo(id)}
            className={cn(
              "cursor-pointer border-b border-transparent py-0.5 transition-colors duration-150 hover:text-foreground",
              listFilter === id ? "border-accent text-accent" : "text-muted-foreground",
            )}
          >
            {id === undefined ? "all" : listName(id)}
          </button>
        ))}
      </nav>

      <form onSubmit={onAdd} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-border py-2">
        <span aria-hidden className="text-accent">
          &gt;
        </span>
        <fieldset className="flex gap-1">
          <legend className="sr-only">Card type</legend>
          {(["task", ...TASK_TYPES] as const).map((type) => (
            <label
              key={type}
              className={cn(
                "cursor-pointer px-1 transition-colors duration-150 has-[:focus-visible]:outline-1 has-[:focus-visible]:outline-accent has-[:focus-visible]:outline-dashed",
                cardType === type ? "bg-highlight text-accent" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name="card-type"
                value={type}
                checked={cardType === type}
                onChange={() => pickType(type)}
                className="sr-only"
              />
              {cardType === type ? `[${type}]` : ` ${type} `}
            </label>
          ))}
        </fieldset>
        <input
          ref={addInput}
          aria-label={cardType === "task" ? "New task" : `New ${cardType}`}
          placeholder={`add ${cardType === "task" ? "" : `${cardType} `}to ${STATUS_LABELS[addStatus].toLowerCase()} in ${listName(addParent?.listId ?? addListId)}…`}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-w-48 flex-1 bg-transparent caret-accent outline-none placeholder:text-muted-foreground"
        />
        {parentType !== null && (
          <select
            aria-label={`Parent ${parentType}`}
            value={addParent?.id ?? ""}
            onChange={(e) => setCardParentId(e.target.value === "" ? null : Number(e.target.value))}
            className="max-w-48 cursor-pointer truncate bg-transparent text-muted-foreground outline-none transition-colors duration-150 hover:text-accent"
          >
            <option value="" className="bg-background text-foreground">
              no {parentType}
            </option>
            {parentOptions.map((p) => (
              <option key={p.id} value={p.id} className="bg-background text-foreground">
                under #{p.id} {p.text}
              </option>
            ))}
          </select>
        )}
        {listFilter === undefined && lists.length > 1 && !addParent && (
          <select
            aria-label="List for new tasks"
            value={addListId}
            onChange={(e) => setPickedListId(Number(e.target.value))}
            className="max-w-40 cursor-pointer truncate bg-transparent text-muted-foreground outline-none transition-colors duration-150 hover:text-accent"
          >
            {lists.map((list) => (
              <option key={list.id} value={list.id} className="bg-background text-foreground">
                {list.name}
              </option>
            ))}
          </select>
        )}
        <kbd className="hidden text-muted-foreground sm:inline">{text.trim() ? "↵ add" : "a"}</kbd>
      </form>

      {error && (
        <p role="alert" className="animate-fade-in text-destructive">
          error: {error}
        </p>
      )}

      {cardCount === 0 && <p className="text-muted-foreground">-- no tasks yet; type one above to start --</p>}

      <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
        {TASK_STATUSES.map((status, c) => (
          <section
            key={status}
            aria-label={STATUS_LABELS[status]}
            onDragOver={(e) => {
              if (dragId === null) return;
              e.preventDefault(); // marks the column as a valid drop target
              e.dataTransfer.dropEffect = "move";
              setOverStatus(status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverStatus(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = tasks.find((t) => t.id === dragId);
              setDragId(null);
              setOverStatus(null);
              if (dropped) move(dropped, status);
            }}
            className={cn(
              "flex min-h-24 min-w-0 flex-col gap-1 transition-colors duration-150",
              overStatus === status && dragId !== null && "bg-highlight outline-1 outline-dashed outline-accent",
            )}
          >
            <h2
              className={cn(
                "flex justify-between border-b pb-1 transition-colors duration-150",
                c === col ? "border-accent text-accent" : "border-border text-muted-foreground",
              )}
            >
              <span>{STATUS_LABELS[status]}</span>
              <span>{columns[status].length}</span>
            </h2>
            <ul className="flex flex-col">
              {columns[status].map((task, r) => {
                const isSelected = c === col && r === cursor;
                const checklist = subTaskProgress(tasks, task.id);
                const parent = task.type !== null && task.parentId !== null ? byId.get(task.parentId) : undefined;
                return (
                  <li
                    key={task.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(task.id));
                      setDragId(task.id);
                      setCol(c);
                      setRow(r);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverStatus(null);
                    }}
                    onMouseEnter={() => {
                      setCol(c);
                      setRow(r);
                    }}
                    className={cn(
                      "animate-row-in flex cursor-grab flex-col gap-0.5 px-1 py-1 transition-[background-color,opacity] duration-100 active:cursor-grabbing",
                      isSelected && "bg-highlight",
                      dragId === task.id && "opacity-40",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => open(task)}
                      className={cn(
                        "cursor-pointer break-words text-left transition-colors duration-150 hover:text-accent",
                        task.done && "text-muted-foreground line-through",
                      )}
                    >
                      <span aria-hidden className={cn("mr-1 text-accent", !isSelected && "invisible")}>
                        &gt;
                      </span>
                      {task.priority && <span className="text-accent">★ </span>}
                      {task.type && <TypeBadge type={task.type} />}
                      {task.text}
                    </button>
                    {parent && (
                      <span className="truncate pl-4 text-muted-foreground" title={parent.text}>
                        ↳ {parent.type ?? "in"} {parent.text}
                      </span>
                    )}
                    <span className="flex items-center justify-between gap-2 pl-4 text-muted-foreground">
                      <span className="flex min-w-0 gap-2">
                        <span className="truncate">{listName(task.listId)}</span>
                        {task.description && <span aria-label="Has a description">☰</span>}
                        {checklist.total > 0 && (
                          <span aria-label={`${checklist.done} of ${checklist.total} sub-items done`}>
                            [{checklist.done}/{checklist.total}]
                          </span>
                        )}
                      </span>
                      <span className="flex gap-2">
                        <button
                          type="button"
                          aria-label={`Move "${task.text}" left`}
                          disabled={c === 0}
                          onClick={() => move(task, stepStatus(task.status, -1, false))}
                          className={cn(
                            "cursor-pointer transition-opacity duration-150 hover:text-accent disabled:cursor-default disabled:opacity-30",
                            !isSelected && "invisible",
                          )}
                        >
                          [&lt;]
                        </button>
                        <button
                          type="button"
                          aria-label={`Move "${task.text}" right`}
                          disabled={c === TASK_STATUSES.length - 1}
                          onClick={() => move(task, stepStatus(task.status, 1, false))}
                          className={cn(
                            "cursor-pointer transition-opacity duration-150 hover:text-accent disabled:cursor-default disabled:opacity-30",
                            !isSelected && "invisible",
                          )}
                        >
                          [&gt;]
                        </button>
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              aria-label={`Add a task to ${STATUS_LABELS[status]}`}
              onClick={() => addTo(status)}
              className="cursor-pointer self-start px-1 text-muted-foreground transition-colors duration-150 hover:text-accent"
            >
              [+] add card
            </button>
          </section>
        ))}
      </div>

      <footer className="mt-auto pt-6 text-muted-foreground">
        click a card to open it · drag cards between columns · j/k card · [ ] column · , . move · enter open · a add · p filter list
      </footer>

      {openTask && (
        <TaskDrawer
          key={openTask.id}
          task={openTask}
          subTasks={tasks.filter((t) => isChecklistItemOf(t, openTask.id))}
          listName={listName(openTask.listId)}
          onClose={closeDrawer}
        />
      )}
    </main>
  );
}
