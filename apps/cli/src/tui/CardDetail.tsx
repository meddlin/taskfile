import { useRef, type ReactElement, type ReactNode, type RefObject } from "react";
import { Box, Text, useBoxMetrics, type DOMElement } from "ink";
import { STATUS_LABELS } from "../board.js";
import { labelTask } from "../hierarchy.js";
import type { Task } from "../store.js";
import { columnWindow, moreLabel } from "./columnWindow.js";
import { shareRows } from "./shareRows.js";
import { theme } from "./theme.js";

// A section cut shorter than this can't show both a line of its own and a "more" line.
const MIN_SECTION_ROWS = 2;

function MoreLine({ above, below }: { above: number; below: number }): ReactElement {
  return (
    <Box height={1} flexShrink={0}>
      <Text dimColor wrap="truncate-end">
        {moreLabel({ above, below })}
      </Text>
    </Box>
  );
}

// Lays out `children` at their full height without drawing them, so `sizeRef` can measure it. The
// inner box is absolute because anything in the flow is measured no taller than the room it has.
function Measure({ sizeRef, children }: { sizeRef: RefObject<DOMElement | null>; children: ReactNode }): ReactElement {
  return (
    <Box height={0} flexShrink={0} overflow="hidden" aria-hidden>
      <Box ref={sizeRef} position="absolute" width="100%" flexDirection="column">
        {children}
      </Box>
    </Box>
  );
}

// Child cards or sub-items in `rows` rows. Long texts wrap while the whole list fits; otherwise
// each item gets one row and the list scrolls to the selected one.
function TaskRows({
  tasks,
  label,
  selectedRow,
  dimDone = false,
  rows,
  fullRows,
  sizeRef,
}: {
  tasks: Task[];
  label: (task: Task) => string;
  selectedRow?: number;
  dimDone?: boolean;
  // Undefined until measured.
  rows: number | undefined;
  fullRows: number;
  sizeRef: RefObject<DOMElement | null>;
}): ReactElement {
  const fits = rows === undefined || rows >= fullRows;
  const view = columnWindow(tasks.length, selectedRow ?? 0, fits ? Infinity : rows);

  return (
    <>
      <Measure sizeRef={sizeRef}>
        {tasks.map((task) => (
          <Text key={task.id}>{label(task)}</Text>
        ))}
      </Measure>
      <Box height={rows} flexDirection="column" flexShrink={0} overflow="hidden">
        {tasks.slice(view.start, view.end).map((task, index) => (
          <Box key={task.id} height={fits ? undefined : 1} flexShrink={0} overflow="hidden">
            <Text
              wrap={fits ? "wrap" : "truncate-end"}
              inverse={view.start + index === selectedRow}
              dimColor={dimDone && task.done}
              strikethrough={task.done}
            >
              {label(task)}
            </Text>
          </Box>
        ))}
        {view.above + view.below > 0 && <MoreLine above={view.above} below={view.below} />}
      </Box>
    </>
  );
}

function doneCount(tasks: Task[]): string {
  return `${tasks.filter((task) => task.done).length}/${tasks.length}`;
}

// The open card: title, status, description, child cards and sub-items. When they are taller than
// the frame, the last three share the rows left over and each says how much of it is hidden.
export function CardDetail({
  card,
  parent,
  childCards,
  subTasks,
  selectedSubRow,
}: {
  card: Task;
  parent: Task | undefined;
  childCards: Task[];
  subTasks: Task[];
  selectedSubRow: number;
}): ReactElement {
  // As in BoardColumn, the free rows are measured rather than computed, since the title, the hint
  // and the prompts under the card can wrap. The box's zero flexBasis and the full heights measured
  // apart from what is drawn keep the result from depending on itself.
  const area = useRef<DOMElement>(null);
  const descriptionText = useRef<DOMElement>(null);
  const childRows = useRef<DOMElement>(null);
  const subTaskRows = useRef<DOMElement>(null);
  const { height: areaHeight, hasMeasured } = useBoxMetrics(area);
  const { height: descriptionHeight } = useBoxMetrics(descriptionText);
  const { height: childHeight } = useBoxMetrics(childRows);
  const { height: subTaskHeight } = useBoxMetrics(subTaskRows);

  // In the order they get rows: the sub-items hold the selection, so they come first.
  const wants = [Math.max(subTaskHeight, 1), childHeight, descriptionHeight];
  const headings = childCards.length > 0 ? 2 : 1;
  const gaps = headings + 1;
  const roomy = shareRows(areaHeight - headings - gaps, wants);
  // Too tight: use the blank lines between sections for content instead.
  const compact = hasMeasured && wants.some((want, index) => roomy[index]! < Math.min(want, MIN_SECTION_ROWS));
  const shares = compact ? shareRows(areaHeight - headings, wants) : roomy;
  const [subTaskShare, childShare, descriptionShare] = hasMeasured ? shares : [];
  const gap = compact ? 0 : 1;
  // No taller than its content, so a prompt sits right under a short card.
  const fullHeight = wants.reduce((sum, want) => sum + want, headings + gaps);
  const descriptionCut =
    descriptionShare !== undefined && descriptionShare >= MIN_SECTION_ROWS && descriptionShare < descriptionHeight;
  const description =
    card.description.length > 0 ? (
      <Text>{card.description}</Text>
    ) : (
      <Text dimColor>No description. Press e to add one.</Text>
    );

  return (
    <>
      {/* A title too long for the frame is cut before the sections are. */}
      <Box flexDirection="column" minHeight={1} overflow="hidden">
        <Box flexShrink={0}>
          <Text bold>
            #{card.id} {card.text}
            {card.priority ? <Text color={theme.accent}> ★</Text> : null}
          </Text>
        </Box>
      </Box>
      <Box flexShrink={0}>
        <Text dimColor>
          {card.type ? `${card.type} · ` : ""}
          {STATUS_LABELS[card.status]}
          {parent ? ` · under #${parent.id} ${labelTask(parent)}` : ""}
        </Text>
      </Box>
      <Box
        ref={area}
        flexDirection="column"
        flexGrow={1}
        flexShrink={0}
        flexBasis={0}
        minHeight={headings + 1}
        maxHeight={hasMeasured ? fullHeight : undefined}
        overflow="hidden"
      >
        <Measure sizeRef={descriptionText}>{description}</Measure>
        <Box
          marginTop={gap}
          height={descriptionCut ? descriptionShare - 1 : descriptionShare}
          flexShrink={0}
          overflow="hidden"
        >
          {description}
        </Box>
        {descriptionCut && <MoreLine above={0} below={descriptionHeight - descriptionShare + 1} />}
        {childCards.length > 0 && (
          <Box marginTop={gap} flexDirection="column" flexShrink={0}>
            <Box height={1} flexShrink={0}>
              <Text bold>
                {card.type === "epic" ? "Stories" : "Issues"} ({doneCount(childCards)})
              </Text>
            </Box>
            <TaskRows
              tasks={childCards}
              label={(task) => `#${task.id} ${labelTask(task)} [${STATUS_LABELS[task.status]}]`}
              dimDone
              rows={childShare}
              fullRows={childHeight}
              sizeRef={childRows}
            />
          </Box>
        )}
        <Box marginTop={gap} flexDirection="column" flexShrink={0}>
          <Box height={1} flexShrink={0}>
            <Text bold>Sub-items ({doneCount(subTasks)})</Text>
          </Box>
          {subTasks.length === 0 && <Text dimColor>None. Press s to add one.</Text>}
          {subTasks.length > 0 && (
            <TaskRows
              tasks={subTasks}
              label={(task) => `${task.done ? "[x]" : "[ ]"} #${task.id} ${task.text}`}
              selectedRow={selectedSubRow}
              rows={subTaskShare}
              fullRows={subTaskHeight}
              sizeRef={subTaskRows}
            />
          )}
        </Box>
      </Box>
    </>
  );
}
