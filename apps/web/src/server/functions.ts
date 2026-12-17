import { createServerFn } from "@tanstack/react-start";
import { isTaskStatus, type TaskStatus } from "./board";
import type { DataLocation } from "./data-location";
import type { List, NewCard, Task } from "./store";

// Handlers import the store lazily so node:sqlite never reaches the client bundle.
async function store() {
  return (await import("./db")).getStore();
}

export interface Board {
  lists: List[];
  activeListId: number;
  tasks: Task[];
}

export const getBoard = createServerFn({ method: "GET" })
  .validator((data: { listId?: number }) => data)
  .handler(async ({ data }): Promise<Board> => {
    const s = await store();
    const lists = s.loadLists();
    const active = lists.find((l) => l.id === data.listId) ?? lists[0]!;
    return { lists, activeListId: active.id, tasks: s.loadTasks(active.id) };
  });

// Mutations return a message on failure rather than throwing, so the UI can show it inline.
export interface ActionResult {
  error?: string;
  id?: number;
}

function toResult(r: { status: string; reason?: string; value?: { id: number } }): ActionResult {
  if (r.status === "ok") return { id: r.value?.id };
  if (r.status === "blocked") return { error: r.reason };
  return { error: "Not found." };
}

// Rejects a status that isn't a board column; request bodies aren't checked against the types.
function checkStatus<T extends { status?: TaskStatus }>(data: T): T {
  if (data.status !== undefined && !isTaskStatus(data.status)) {
    throw new Error(`Unknown status: ${String(data.status)}`);
  }
  return data;
}

export const addTask = createServerFn({ method: "POST" })
  .validator((data: { listId: number; text: string; description?: string; status?: TaskStatus }) => checkStatus(data))
  .handler(
    async ({ data }): Promise<ActionResult> =>
      toResult((await store()).addTask(data.listId, data.text, { description: data.description, status: data.status })),
  );

export const updateTask = createServerFn({ method: "POST" })
  .validator((data: { id: number; text: string; description: string }) => data)
  .handler(
    async ({ data }): Promise<ActionResult> =>
      toResult((await store()).updateTask(data.id, { text: String(data.text), description: String(data.description) })),
  );

export const setTaskPriority = createServerFn({ method: "POST" })
  .validator((data: { id: number; priority: boolean }) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).setPriority(data.id, data.priority === true)));

export const addSubTask = createServerFn({ method: "POST" })
  .validator((data: { parentId: number; text: string }) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).addSubTask(data.parentId, data.text)));

export const toggleTask = createServerFn({ method: "POST" })
  .validator((data: { id: number }) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).toggleTask(data.id)));

export const removeTask = createServerFn({ method: "POST" })
  .validator((data: { id: number }) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).removeTask(data.id)));

export const createList = createServerFn({ method: "POST" })
  .validator((data: { name: string }) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).createList(data.name)));

// Every task, sub-items included: cards show their checklist and the detail drawer edits it.
export interface StatusBoard {
  lists: List[];
  tasks: Task[];
}

export const getStatusBoard = createServerFn({ method: "GET" }).handler(async (): Promise<StatusBoard> => {
  const s = await store();
  return { lists: s.loadLists(), tasks: s.loadBoardTasks() };
});

// Epics, stories and issues; plain tasks use addTask. The store checks the type, parent and column.
export const addCard = createServerFn({ method: "POST" })
  .validator((data: NewCard) => data)
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).addCard(data)));

export const setTaskStatus = createServerFn({ method: "POST" })
  .validator((data: { id: number; status: TaskStatus }) => {
    if (!isTaskStatus(data.status)) throw new Error(`Unknown status: ${String(data.status)}`);
    return data;
  })
  .handler(async ({ data }): Promise<ActionResult> => toResult((await store()).setStatus(data.id, data.status)));

// Settings page: where the database lives. Imported lazily like the store, to keep node:fs off the client.
export const getDataLocation = createServerFn({ method: "GET" }).handler(async (): Promise<DataLocation> => {
  return (await import("./data-location")).describeDataLocation();
});

export interface ChangeLocationInput {
  path: string;
}

export const setDataLocation = createServerFn({ method: "POST" })
  .validator((data: ChangeLocationInput) => data)
  .handler(async ({ data }) => (await import("./db")).changeDataLocation(data.path));
