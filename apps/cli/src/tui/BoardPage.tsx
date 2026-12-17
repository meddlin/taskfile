import { useEffect, useState, type ReactElement } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { STATUS_LABELS, TASK_STATUSES, groupByStatus, stepStatus } from "../board.js";
import { PARENT_TYPE, TASK_TYPES, labelTask, type TaskType } from "../hierarchy.js";
import { addCard, loadBoardTasks, loadCardParents, loadLists, setStatus, type List, type Task } from "../store.js";
import { NewCardModal, newCardFields, type NewCardField } from "./NewCardModal.js";
import { theme } from "./theme.js";

const BOARD_HINT =
  "↑/k ↓/j card · [ ] column · , . move card · a new card · r remove from board · ←/→ nav focus · Tab switch · q quit";
const NEW_CARD_HINT = "←/→ change · Tab/↓ next field · ↑ previous · enter create · esc cancel";

interface CardDraft {
  type: TaskType;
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

export function BoardPage({
  visible,
  active,
  setMessage,
  onNavLockChange,
  onHintChange,
}: {
  visible: boolean;
  active: boolean;
  setMessage: (message: string | undefined) => void;
  onNavLockChange: (locked: boolean) => void;
  onHintChange: (hint: string) => void;
}): ReactElement {
  const { exit } = useApp();
  const [tasks, setTasks] = useState<Task[]>(() => loadBoardTasks());
  const [column, setColumn] = useState(0);
  const [row, setRow] = useState(0);
  // The new-card form while it is open; its parent and list choices are loaded when it opens.
  const [draft, setDraft] = useState<CardDraft | undefined>(undefined);
  const [parents, setParents] = useState<Task[]>([]);
  const [lists, setLists] = useState<List[]>([]);

  useEffect(() => {
    if (visible) setTasks(loadBoardTasks());
  }, [visible]);

  useEffect(() => {
    onNavLockChange(draft !== undefined);
    if (active) onHintChange(draft ? NEW_CARD_HINT : BOARD_HINT);
  }, [active, draft !== undefined, onNavLockChange, onHintChange]);

  const columns = groupByStatus(tasks);
  const selectedRow = Math.min(row, Math.max(columns[TASK_STATUSES[column]!].length - 1, 0));
  const selected = columns[TASK_STATUSES[column]!][selectedRow];

  function selectColumn(next: number): void {
    setColumn(Math.min(Math.max(next, 0), TASK_STATUSES.length - 1));
    setRow(0);
  }

  // Applies a status change to the selected card, then keeps the cursor on it (or its neighbour
  // when it leaves the board).
  function changeStatus(task: Task, status: ReturnType<typeof stepStatus>): void {
    const result = setStatus(task.id, status);
    if (result.status === "blocked") {
      setMessage(result.reason);
      return;
    }
    const nextTasks = loadBoardTasks();
    setTasks(nextTasks);
    if (status !== null) {
      const nextColumn = TASK_STATUSES.indexOf(status);
      setColumn(nextColumn);
      setRow(groupByStatus(nextTasks)[status].findIndex((candidate) => candidate.id === task.id));
    }
  }

  // Opens the form. With an epic selected it starts as a story under that epic, with a story
  // selected as an issue under that story; otherwise as a standalone issue.
  function openNewCard(): void {
    const nextLists = loadLists();
    setParents(loadCardParents());
    setLists(nextLists);
    const childType = selected?.type === "epic" ? "story" : selected?.type === "story" ? "issue" : undefined;
    setDraft({
      type: childType ?? "issue",
      title: "",
      parentId: childType ? selected!.id : null,
      listId: nextLists[0]!.id,
      focus: "type",
    });
  }

  function createCard(current: CardDraft): void {
    const status = TASK_STATUSES[column]!;
    const result = addCard({ text: current.title, type: current.type, parentId: current.parentId, listId: current.listId, status });
    if (result.status !== "ok") {
      setMessage(result.status === "blocked" ? result.reason : "That parent no longer exists.");
      return;
    }
    const nextTasks = loadBoardTasks();
    setTasks(nextTasks);
    setRow(groupByStatus(nextTasks)[status].findIndex((candidate) => candidate.id === result.task.id));
    setDraft(undefined);
  }

  function handleDraftInput(current: CardDraft, input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]): void {
    if (key.escape) {
      setDraft(undefined);
      return;
    }

    const fields = newCardFields({ type: current.type, parentId: current.parentId, listCount: lists.length });
    const step = key.tab ? (key.shift ? -1 : 1) : key.downArrow ? 1 : key.upArrow ? -1 : 0;
    if (step !== 0) {
      setDraft({ ...current, focus: cycle(fields, current.focus, step) });
      return;
    }

    // The title field's own TextInput handles typing and Enter (onSubmit).
    if (current.focus === "title") return;

    const delta = key.rightArrow || input === " " ? 1 : key.leftArrow ? -1 : 0;
    if (current.focus === "type" && delta !== 0) {
      const type = cycle(TASK_TYPES, current.type, delta);
      // A parent chosen for another type no longer fits.
      const keepParent = parents.some((p) => p.id === current.parentId && p.type === PARENT_TYPE[type]);
      setDraft({ ...current, type, parentId: keepParent ? current.parentId : null });
    } else if (current.focus === "parent" && delta !== 0) {
      const options = [null, ...parents.filter((p) => p.type === PARENT_TYPE[current.type]).map((p) => p.id)];
      setDraft({ ...current, parentId: cycle(options, current.parentId, delta) });
    } else if (current.focus === "list" && delta !== 0) {
      setDraft({ ...current, listId: cycle(lists.map((l) => l.id), current.listId, delta) });
    } else if (key.return) {
      if (current.focus === "type") setDraft({ ...current, focus: "title" });
      else if (current.focus === "cancel") setDraft(undefined);
      else createCard(current);
    }
  }

  useInput(
    (input, key) => {
      setMessage(undefined);

      if (draft) {
        handleDraftInput(draft, input, key);
        return;
      }

      if (input === "q" || key.escape) {
        exit();
        return;
      }

      if (key.upArrow || input === "k") {
        setRow(Math.max(selectedRow - 1, 0));
      } else if (key.downArrow || input === "j") {
        setRow(Math.min(selectedRow + 1, Math.max(columns[TASK_STATUSES[column]!].length - 1, 0)));
      } else if (input === "[") {
        selectColumn(column - 1);
      } else if (input === "]") {
        selectColumn(column + 1);
      } else if (input === "a") {
        openNewCard();
      } else if (selected && (input === "," || input === ".")) {
        const delta = input === "." ? 1 : -1;
        const status = stepStatus(selected.status, delta, false);
        if (status !== selected.status) changeStatus(selected, status);
      } else if (selected && input === "r") {
        changeStatus(selected, null);
      }
    },
    { isActive: active },
  );

  if (!visible) return <></>;

  const byId = new Map([...parents, ...tasks].map((task) => [task.id, task]));

  return (
    <Box flexDirection="column" flexGrow={1}>
      {draft && (
        <NewCardModal
          focus={draft.focus}
          type={draft.type}
          title={draft.title}
          onTitleChange={(title) => setDraft({ ...draft, title })}
          onSubmit={() => createCard(draft)}
          parent={draft.parentId === null ? undefined : byId.get(draft.parentId)}
          parentType={PARENT_TYPE[draft.type]}
          listName={lists.find((l) => l.id === draft.listId)?.name ?? ""}
          fields={newCardFields({ type: draft.type, parentId: draft.parentId, listCount: lists.length })}
          columnLabel={STATUS_LABELS[TASK_STATUSES[column]!]}
        />
      )}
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
                {`#${task.id} ${labelTask(task)}`}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
