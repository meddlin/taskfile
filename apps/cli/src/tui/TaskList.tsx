import { useEffect, useState, type ReactElement } from "react";
import { Box, Text } from "ink";
import { STATUS_LABELS } from "../board.js";
import { labelTask, taskDepths } from "../hierarchy.js";
import type { Task } from "../store.js";

const TWINKLE_FRAMES = ["yellow", "yellowBright", "white", "yellowBright"] as const;
const TWINKLE_INTERVAL_MS = 400;

export function TaskList({
  tasks,
  selectedIndex,
  showStatus = true,
}: {
  tasks: Task[];
  selectedIndex: number;
  // Off for snapshots, which only record the checkbox.
  showStatus?: boolean;
}): ReactElement {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => (t + 1) % TWINKLE_FRAMES.length), TWINKLE_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  if (tasks.length === 0) {
    return <Text dimColor>No tasks yet. Press a to add one.</Text>;
  }

  const depths = taskDepths(tasks);

  return (
    <Box flexDirection="column">
      {tasks.map((task, index) => {
        const marker = task.done ? "[x]" : "[ ]";
        const selected = index === selectedIndex;
        const depth = depths.get(task.id) ?? 0;
        const text = `${marker} #${task.id} ${labelTask(task)}`;
        const label = depth > 0 ? `${"  ".repeat(depth)}- ${text}` : text;
        return (
          <Box key={task.id}>
            <Text color={task.priority ? TWINKLE_FRAMES[tick] : undefined}>{task.priority ? "*" : " "}</Text>
            <Text inverse={selected} strikethrough={task.done}>
              {" " + label}
            </Text>
            {showStatus && task.parentId === null && <Text dimColor>{` [${STATUS_LABELS[task.status]}]`}</Text>}
            {task.description.length > 0 && <Text dimColor> ☰</Text>}
          </Box>
        );
      })}
    </Box>
  );
}
