import { useEffect, useState, type ReactElement } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { STATUS_LABELS, TASK_STATUSES, groupByStatus, stepStatus, subTaskProgress, type TaskStatus } from "../board.js";
import { isChecklistItemOf, labelTask } from "../hierarchy.js";
import {
  addCard,
  addTask,
  computeProgress,
  hasSubItems,
  loadBoardTasks,
  removeTask,
  setPriority,
  setStatus,
  toggleTask,
  updateTask,
  type List,
  type Task,
} from "../store.js";
import { AddTaskInput } from "./AddTaskInput.js";
import { EDIT_HINT, EditTaskModal, cycleEditFocus, type EditFocus } from "./EditTaskModal.js";
import { CARD_KINDS, NewCardModal, newCardFields, parentTypeOf, type CardKind, type NewCardField } from "./NewCardModal.js";
import { theme } from "./theme.js";

// "board" shows the columns; "detail" shows one card's title, description and sub-items.
type Mode = "board" | "detail" | "add" | "add-subtask" | "edit" | "confirm-delete";

const BOARD_HINT =
  "↑/k ↓/j card · [ ] column · enter open · a add · e edit · , . move card · p filter list · d delete · ←/→ nav focus · Tab switch · q quit";
const DETAIL_HINT =
  "e edit · , . move card · ↑/k ↓/j sub-item · space toggle sub-item · s add sub-item · x delete sub-item · d delete task · esc back";
const INPUT_HINT = "enter save · esc cancel";
const NEW_CARD_HINT = "←/→ change · Tab/↓ next field · ↑ previous · enter create · esc cancel";

// The new-card form ("add" mode): a plain task or an epic, story or issue, with its parent and,
// without one, its list.
interface CardDraft {
  kind: CardKind;
  title: string;
  parentId: number | null;
  listId: number;
  focus: NewCardField;
}

// Steps through `options` (wrapping) from the current value.
function cycle<T>(options: readonly T[], current: T, delta: 1 | -1): T {
  const index = options.indexOf(current);
  return options[(index + delta + options.length) % options.length]!;
}
const CONFIRM_HINT = "y/enter confirm delete · n/esc cancel";

export function cardLabel(task: Task, tasks: Task[]): string {
  const { done, total } = subTaskProgress(tasks, task.id);
  const priority = task.priority ? "★ " : "";
  const description = task.description.length > 0 ? " ☰" : "";
  const checklist = total > 0 ? ` [${done}/${total}]` : "";
  return `#${task.id} ${priority}${labelTask(task)}${description}${checklist}`;
}

export function BoardPage({
  visible,
  active,
  lists,
  setMessage,
  onHintChange,
  onNavLockChange,
  onProgressChange,
}: {
  visible: boolean;
  active: boolean;
  lists: List[];
  setMessage: (message: string | undefined) => void;
  onHintChange: (hint: string) => void;
  onNavLockChange: (locked: boolean) => void;
  onProgressChange: (progress: { done: number; total: number }) => void;
}): ReactElement {
  const { exit } = useApp();
  const [tasks, setTasks] = useState<Task[]>(() => loadBoardTasks());
  const [column, setColumn] = useState(0);
  const [row, setRow] = useState(0);
  // Only show cards from one list; null shows every list.
  const [listFilter, setListFilter] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("board");
  const [openId, setOpenId] = useState<number | null>(null);
  const [subRow, setSubRow] = useState(0);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  // Where edit and delete return to: the board or the open card.
  const [returnMode, setReturnMode] = useState<"board" | "detail">("board");
  const [editValue, setEditValue] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPriority, setEditPriority] = useState(false);
  const [editFocus, setEditFocus] = useState<EditFocus>("input");
  const [draft, setDraft] = useState<CardDraft | undefined>(undefined);

  // A filtered list that was deleted falls back to showing everything.
  const activeFilter = listFilter !== null && lists.some((list) => list.id === listFilter) ? listFilter : null;
  const shown = activeFilter === null ? tasks : tasks.filter((task) => task.listId === activeFilter);
  const columns = groupByStatus(shown);
  const columnCards = columns[TASK_STATUSES[column]!];
  const selectedRow = Math.min(row, Math.max(columnCards.length - 1, 0));
  const selected = columnCards[selectedRow];
  const open = openId === null ? undefined : tasks.find((task) => task.id === openId);
  // The open card's checklist (plain sub-items); its typed children (an epic's stories, a story's
  // issues) are cards of their own, listed separately.
  const subTasks = open ? tasks.filter((task) => isChecklistItemOf(task, open.id)) : [];
  const childCards = open ? tasks.filter((task) => task.parentId === open.id && task.type !== null) : [];
  const openParent = open?.parentId != null && open.type !== null ? tasks.find((task) => task.id === open.parentId) : undefined;
  const selectedSubRow = Math.min(subRow, Math.max(subTasks.length - 1, 0));
  const listName = (id: number): string => lists.find((list) => list.id === id)?.name ?? "?";

  useEffect(() => {
    if (visible) setTasks(loadBoardTasks());
  }, [visible]);

  useEffect(() => {
    onNavLockChange(mode === "add" || mode === "add-subtask" || mode === "edit");
    if (!active) return;
    const hints: Record<Mode, string> = {
      board: BOARD_HINT,
      detail: DETAIL_HINT,
      add: NEW_CARD_HINT,
      "add-subtask": INPUT_HINT,
      edit: EDIT_HINT,
      "confirm-delete": CONFIRM_HINT,
    };
    onHintChange(hints[mode]);
  }, [mode, active, onHintChange, onNavLockChange]);

  useEffect(() => {
    if (!visible) return;
    const { done, total } = computeProgress(shown);
    onProgressChange({ done, total });
  }, [tasks, activeFilter, visible, onProgressChange]);

  function reload(): Task[] {
    const next = loadBoardTasks();
    setTasks(next);
    return next;
  }

  // Keeps the cursor on a card after it changes column (or is created).
  function follow(nextTasks: Task[], taskId: number, status: TaskStatus): void {
    const visibleTasks = activeFilter === null ? nextTasks : nextTasks.filter((task) => task.listId === activeFilter);
    setColumn(TASK_STATUSES.indexOf(status));
    setRow(Math.max(groupByStatus(visibleTasks)[status].findIndex((candidate) => candidate.id === taskId), 0));
  }

  function changeStatus(task: Task, status: TaskStatus): void {
    if (status === task.status) return;
    const result = setStatus(task.id, status);
    if (result.status === "blocked") {
      setMessage(result.reason);
      return;
    }
    follow(reload(), task.id, status);
  }

  function selectColumn(next: number): void {
    setColumn(Math.min(Math.max(next, 0), TASK_STATUSES.length - 1));
    setRow(0);
  }

  function cycleFilter(): void {
    const options = [null, ...lists.map((list) => list.id)];
    const next = options[(options.indexOf(activeFilter) + 1) % options.length]!;
    setListFilter(next);
    setRow(0);
    setMessage(`Showing ${next === null ? "all lists" : `list: ${listName(next)}`}`);
  }

  function startEdit(task: Task, from: "board" | "detail"): void {
    setOpenId(task.id);
    setEditValue(task.text);
    setEditDescription(task.description);
    setEditPriority(task.priority);
    setEditFocus("input");
    setReturnMode(from);
    setMode("edit");
  }

  function commitEdit(): void {
    if (openId === null) {
      setMode(returnMode);
      return;
    }
    const result = updateTask(openId, editValue, editDescription);
    if (result.status === "blocked") {
      setMessage(result.reason);
      return;
    }
    if (result.status === "ok") setPriority(openId, editPriority);
    reload();
    setMode(returnMode);
  }

  // Opens the new-card form. With an epic selected it starts as a story under that epic, with a
  // story selected as an issue under that story; otherwise as a plain task.
  function openNewCard(): void {
    const kind: CardKind = selected?.type === "epic" ? "story" : selected?.type === "story" ? "issue" : "task";
    setDraft({
      kind,
      title: "",
      parentId: kind === "task" ? null : selected!.id,
      listId: activeFilter ?? lists[0]!.id,
      focus: "type",
    });
    setMode("add");
  }

  // Parents a new card can pick: the epics or stories in view, so the new card stays in view too.
  function parentOptions(kind: CardKind): Task[] {
    const parentType = parentTypeOf(kind);
    return parentType === null ? [] : shown.filter((task) => task.type === parentType);
  }

  function createCard(current: CardDraft): void {
    const status = TASK_STATUSES[column]!;
    let id: number;
    if (current.kind === "task") {
      const title = current.title.trim();
      if (title.length === 0) {
        setMessage("Task title cannot be empty.");
        return;
      }
      id = addTask(current.listId, title, null, { status }).id;
    } else {
      const result = addCard({ text: current.title, type: current.kind, parentId: current.parentId, listId: current.listId, status });
      if (result.status !== "ok") {
        setMessage(result.status === "blocked" ? result.reason : "That parent no longer exists.");
        return;
      }
      id = result.task.id;
    }
    follow(reload(), id, status);
    setDraft(undefined);
    setMode("board");
  }

  function handleDraftInput(current: CardDraft, input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]): void {
    if (key.escape) {
      setDraft(undefined);
      setMode("board");
      return;
    }

    const fields = newCardFields({ kind: current.kind, parentId: current.parentId, canPickList: activeFilter === null && lists.length > 1 });
    const step = key.tab ? (key.shift ? -1 : 1) : key.downArrow ? 1 : key.upArrow ? -1 : 0;
    if (step !== 0) {
      setDraft({ ...current, focus: cycle(fields, current.focus, step) });
      return;
    }

    // The title field's own TextInput handles typing and Enter (onSubmit).
    if (current.focus === "title") return;

    const delta = key.rightArrow || input === " " ? 1 : key.leftArrow ? -1 : 0;
    if (current.focus === "type" && delta !== 0) {
      const kind = cycle(CARD_KINDS, current.kind, delta);
      // A parent chosen for another type no longer fits.
      const keepParent = parentOptions(kind).some((task) => task.id === current.parentId);
      setDraft({ ...current, kind, parentId: keepParent ? current.parentId : null });
    } else if (current.focus === "parent" && delta !== 0) {
      const options = [null, ...parentOptions(current.kind).map((task) => task.id)];
      setDraft({ ...current, parentId: cycle(options, current.parentId, delta) });
    } else if (current.focus === "list" && delta !== 0) {
      setDraft({ ...current, listId: cycle(lists.map((list) => list.id), current.listId, delta) });
    } else if (key.return) {
      if (current.focus === "type") setDraft({ ...current, focus: "title" });
      else if (current.focus === "cancel") {
        setDraft(undefined);
        setMode("board");
      } else createCard(current);
    }
  }

  function askDelete(task: Task, from: "board" | "detail"): void {
    if (hasSubItems(task.id)) {
      setMessage("Delete all sub-items first.");
      return;
    }
    setPendingDeleteId(task.id);
    setReturnMode(from);
    setMode("confirm-delete");
  }

  function confirmDelete(): void {
    if (pendingDeleteId !== null) {
      const result = removeTask(pendingDeleteId);
      if (result.status === "blocked") setMessage(result.reason);
      reload();
      // Deleting the open card itself leaves nothing to return to.
      setMode(pendingDeleteId === openId && returnMode === "detail" ? "board" : returnMode);
    } else {
      setMode(returnMode);
    }
    setPendingDeleteId(null);
  }

  useInput(
    (input, key) => {
      setMessage(undefined);

      if (mode === "add") {
        if (draft) handleDraftInput(draft, input, key);
        else setMode("board");
        return;
      }

      if (mode === "add-subtask") {
        if (key.escape) setMode("detail");
        return;
      }

      if (mode === "edit") {
        if (key.escape) {
          setMode(returnMode);
        } else if (key.ctrl && input === "s") {
          commitEdit();
        } else if (key.tab) {
          setEditFocus(cycleEditFocus(editFocus, key.shift));
        } else if (editFocus === "priority" && (input === " " || key.return)) {
          setEditPriority((priority) => !priority);
        } else if (key.return && editFocus === "save") {
          commitEdit();
        } else if (key.return && editFocus === "cancel") {
          setMode(returnMode);
        }
        return;
      }

      if (mode === "confirm-delete") {
        if (input === "y" || key.return) {
          confirmDelete();
        } else if (input === "n" || key.escape) {
          setPendingDeleteId(null);
          setMode(returnMode);
        }
        return;
      }

      if (mode === "detail") {
        if (!open) {
          setMode("board");
          return;
        }
        if (key.escape) {
          setMode("board");
          follow(tasks, open.id, open.status);
        } else if (input === "e") {
          startEdit(open, "detail");
        } else if (input === "," || input === ".") {
          const status = stepStatus(open.status, input === "." ? 1 : -1, false);
          if (status !== open.status) {
            const result = setStatus(open.id, status);
            if (result.status === "blocked") setMessage(result.reason);
            reload();
          }
        } else if (key.upArrow || input === "k") {
          setSubRow(Math.max(selectedSubRow - 1, 0));
        } else if (key.downArrow || input === "j") {
          setSubRow(Math.min(selectedSubRow + 1, Math.max(subTasks.length - 1, 0)));
        } else if ((input === " " || key.return) && subTasks[selectedSubRow]) {
          const result = toggleTask(subTasks[selectedSubRow]!.id);
          if (result.status === "blocked") setMessage(result.reason);
          reload();
        } else if (input === "s") {
          setMode("add-subtask");
        } else if (input === "x" && subTasks[selectedSubRow]) {
          askDelete(subTasks[selectedSubRow]!, "detail");
        } else if (input === "d") {
          askDelete(open, "detail");
        }
        return;
      }

      // mode === "board"
      if (input === "q" || key.escape) {
        exit();
        return;
      }

      if (key.upArrow || input === "k") {
        setRow(Math.max(selectedRow - 1, 0));
      } else if (key.downArrow || input === "j") {
        setRow(Math.min(selectedRow + 1, Math.max(columnCards.length - 1, 0)));
      } else if (input === "[") {
        selectColumn(column - 1);
      } else if (input === "]") {
        selectColumn(column + 1);
      } else if (input === "p") {
        cycleFilter();
      } else if (input === "a") {
        openNewCard();
      } else if (selected && (input === "," || input === ".")) {
        changeStatus(selected, stepStatus(selected.status, input === "." ? 1 : -1, false));
      } else if (selected && key.return) {
        setOpenId(selected.id);
        setSubRow(0);
        setMode("detail");
      } else if (selected && input === "e") {
        startEdit(selected, "board");
      } else if (selected && (input === "d" || input === "x")) {
        askDelete(selected, "board");
      }
    },
    { isActive: active },
  );

  if (!visible) return <></>;

  const pendingDelete = tasks.find((task) => task.id === pendingDeleteId);
  const addStatus = TASK_STATUSES[column]!;
  const draftParent = draft?.parentId == null ? undefined : tasks.find((task) => task.id === draft.parentId);

  if (mode === "edit") {
    return (
      <EditTaskModal
        value={editValue}
        onChange={setEditValue}
        description={editDescription}
        onDescriptionChange={setEditDescription}
        onSubmit={commitEdit}
        focus={editFocus}
        priority={editPriority}
      />
    );
  }

  const showDetail = open && (mode === "detail" || mode === "add-subtask" || (mode === "confirm-delete" && returnMode === "detail"));

  return (
    <Box flexDirection="column" flexGrow={1}>
      {showDetail ? (
        <Box flexDirection="column">
          <Text bold>
            #{open.id} {open.text}
            {open.priority ? <Text color={theme.accent}> ★</Text> : null}
          </Text>
          <Text dimColor>
            {open.type ? `${open.type} · ` : ""}
            {STATUS_LABELS[open.status]} · list: {listName(open.listId)}
            {openParent ? ` · under #${openParent.id} ${labelTask(openParent)}` : ""}
          </Text>
          <Box marginTop={1}>
            {open.description.length > 0 ? (
              <Text>{open.description}</Text>
            ) : (
              <Text dimColor>No description. Press e to add one.</Text>
            )}
          </Box>
          {childCards.length > 0 && (
            <Box marginTop={1} flexDirection="column">
              <Text bold>
                {open.type === "epic" ? "Stories" : "Issues"} ({childCards.filter((task) => task.done).length}/{childCards.length})
              </Text>
              {childCards.map((task) => (
                <Text key={task.id} dimColor={task.done} strikethrough={task.done}>
                  {`#${task.id} ${labelTask(task)} [${STATUS_LABELS[task.status]}]`}
                </Text>
              ))}
            </Box>
          )}
          <Box marginTop={1} flexDirection="column">
            <Text bold>
              Sub-items ({subTasks.filter((task) => task.done).length}/{subTasks.length})
            </Text>
            {subTasks.length === 0 && <Text dimColor>None. Press s to add one.</Text>}
            {subTasks.map((task, index) => (
              <Text key={task.id} inverse={index === selectedSubRow} strikethrough={task.done}>
                {`${task.done ? "[x]" : "[ ]"} #${task.id} ${task.text}`}
              </Text>
            ))}
          </Box>
        </Box>
      ) : (
        <>
          <Text dimColor>List: {activeFilter === null ? "all" : listName(activeFilter)} (p to change)</Text>
          <Box flexDirection="row" flexGrow={1}>
            {TASK_STATUSES.map((status, index) => (
              <Box key={status} flexDirection="column" width="25%" paddingRight={1}>
                <Text bold color={index === column ? theme.accent : undefined}>
                  {STATUS_LABELS[status]} ({columns[status].length})
                </Text>
                {columns[status].map((task, cardIndex) => (
                  <Text
                    key={task.id}
                    wrap="truncate-end"
                    inverse={index === column && cardIndex === selectedRow}
                    strikethrough={status === "done"}
                  >
                    {cardLabel(task, tasks)}
                  </Text>
                ))}
              </Box>
            ))}
          </Box>
        </>
      )}
      {mode === "confirm-delete" && pendingDelete && <Text>Delete "{pendingDelete.text}"? (y/n)</Text>}
      {mode === "add" && draft && (
        <NewCardModal
          focus={draft.focus}
          kind={draft.kind}
          title={draft.title}
          onTitleChange={(title) => setDraft({ ...draft, title })}
          onSubmit={() => createCard(draft)}
          parent={draftParent}
          listName={listName(draftParent?.listId ?? draft.listId)}
          fields={newCardFields({ kind: draft.kind, parentId: draft.parentId, canPickList: activeFilter === null && lists.length > 1 })}
          columnLabel={STATUS_LABELS[addStatus]}
        />
      )}
      {mode === "add-subtask" && open && (
        <AddTaskInput
          label="New sub-item: "
          onSubmit={(text) => {
            addTask(open.listId, text, open.id);
            const next = reload();
            setSubRow(next.filter((task) => isChecklistItemOf(task, open.id)).length - 1);
            setMode("detail");
          }}
        />
      )}
    </Box>
  );
}
