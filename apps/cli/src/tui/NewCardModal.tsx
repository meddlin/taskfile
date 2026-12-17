import type { ReactElement, ReactNode } from "react";
import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import { TASK_TYPES, type TaskType } from "../hierarchy.js";
import type { List, Task } from "../store.js";
import { theme } from "./theme.js";

export type NewCardField = "type" | "title" | "parent" | "list" | "create" | "cancel";

// The fields Tab visits, in order. The list only matters for a card without a parent (one with a
// parent joins its parent's list), and epics never have a parent.
export function newCardFields({ type, parentId, listCount }: { type: TaskType; parentId: number | null; listCount: number }): NewCardField[] {
  return [
    "type",
    "title",
    ...(type === "epic" ? [] : (["parent"] as const)),
    ...(parentId === null && listCount > 1 ? (["list"] as const) : []),
    "create",
    "cancel",
  ];
}

function Row({ label, focused, children }: { label: string; focused: boolean; children: ReactNode }): ReactElement {
  return (
    <Box>
      <Text color={focused ? theme.accent : undefined}>{focused ? "> " : "  "}</Text>
      <Text dimColor={!focused}>{label.padEnd(8)}</Text>
      {children}
    </Box>
  );
}

export function NewCardModal({
  focus,
  type,
  title,
  onTitleChange,
  onSubmit,
  parent,
  parentType,
  listName,
  fields,
  columnLabel,
}: {
  focus: NewCardField;
  type: TaskType;
  title: string;
  onTitleChange: (text: string) => void;
  onSubmit: () => void;
  parent: Task | undefined;
  parentType: TaskType | null;
  listName: List["name"];
  fields: NewCardField[];
  columnLabel: string;
}): ReactElement {
  return (
    <Box borderStyle="round" borderColor={theme.accent} flexDirection="column" paddingX={1}>
      <Text bold>New card in {columnLabel}</Text>
      <Row label="Type" focused={focus === "type"}>
        {TASK_TYPES.map((candidate) => (
          <Text key={candidate} inverse={candidate === type} color={candidate === type ? theme.accent : undefined}>
            {` ${candidate} `}
          </Text>
        ))}
      </Row>
      <Row label="Title" focused={focus === "title"}>
        <TextInput value={title} onChange={onTitleChange} onSubmit={onSubmit} focus={focus === "title"} placeholder={`${type} title`} />
      </Row>
      {fields.includes("parent") && parentType !== null && (
        <Row label="Parent" focused={focus === "parent"}>
          <Text>{parent ? `‹ #${parent.id} ${parent.text} ›` : `‹ no ${parentType} ›`}</Text>
        </Row>
      )}
      {fields.includes("list") && (
        <Row label="List" focused={focus === "list"}>
          <Text>{`‹ ${listName} ›`}</Text>
        </Row>
      )}
      <Box marginTop={1}>
        <Text inverse={focus === "create"}> [Create] </Text>
        <Text>  </Text>
        <Text inverse={focus === "cancel"}> [Cancel] </Text>
      </Box>
    </Box>
  );
}
