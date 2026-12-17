import type { ReactElement } from "react";
import { Box, Text } from "ink";
import { TaskList } from "./TaskList.js";
import type { SnapshotDetail } from "../snapshots.js";

// Snapshots taken when the app still had several lists keep them as sections; a single list needs
// no heading.
export function SnapshotDetailView({ detail }: { detail: SnapshotDetail }): ReactElement {
  const showHeadings = detail.lists.length > 1;
  return (
    <Box flexDirection="column">
      {detail.lists.map((list, index) => (
        <Box key={index} flexDirection="column" marginBottom={1}>
          {showHeadings && (
            <Text bold underline>
              {list.name}
            </Text>
          )}
          <TaskList tasks={list.tasks} selectedIndex={-1} showStatus={false} />
        </Box>
      ))}
    </Box>
  );
}
