import { useRef, type ReactElement } from "react";
import { Box, Text, useBoxMetrics, type DOMElement } from "ink";
import { STATUS_LABELS, subTaskProgress, type TaskStatus } from "../board.js";
import { labelTask } from "../hierarchy.js";
import type { Task } from "../store.js";
import { columnWindow, moreLabel } from "./columnWindow.js";
import { theme } from "./theme.js";

function cardLabel(task: Task, tasks: Task[]): string {
  const { done, total } = subTaskProgress(tasks, task.id);
  const priority = task.priority ? "★ " : "";
  const description = task.description.length > 0 ? " ☰" : "";
  const checklist = total > 0 ? ` [${done}/${total}]` : "";
  return `#${task.id} ${priority}${labelTask(task)}${description}${checklist}`;
}

// One board column: its header with the full card count, and as many cards as fit under it.
export function BoardColumn({
  status,
  cards,
  tasks,
  selectedRow,
}: {
  status: TaskStatus;
  cards: Task[];
  tasks: Task[];
  // Undefined unless this is the selected column.
  selectedRow: number | undefined;
}): ReactElement {
  // The room for cards is measured rather than computed: the hint and the header wrap in narrow
  // terminals, and the new-card form and delete prompt take rows too. A zero flexBasis makes the
  // box's height come from the free space alone, never from the cards in it.
  const cardArea = useRef<DOMElement>(null);
  const { height, hasMeasured } = useBoxMetrics(cardArea);
  const view = columnWindow(cards.length, selectedRow ?? 0, hasMeasured ? height : Infinity);

  return (
    <Box flexDirection="column" width="25%" paddingRight={1}>
      <Box flexShrink={0}>
        <Text bold color={selectedRow === undefined ? undefined : theme.accent}>
          {STATUS_LABELS[status]} ({cards.length})
        </Text>
      </Box>
      <Box ref={cardArea} flexDirection="column" flexGrow={1} flexBasis={0} overflow="hidden">
        {cards.slice(view.start, view.end).map((task, index) => (
          <Box key={task.id} height={1} flexShrink={0} overflow="hidden">
            <Text wrap="truncate-end" inverse={view.start + index === selectedRow} strikethrough={status === "done"}>
              {cardLabel(task, tasks)}
            </Text>
          </Box>
        ))}
        {view.above + view.below > 0 && (
          <Box height={1} flexShrink={0}>
            <Text dimColor wrap="truncate-end">
              {moreLabel(view)}
            </Text>
          </Box>
        )}
      </Box>
    </Box>
  );
}
