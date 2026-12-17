import type { ReactElement, ReactNode } from "react";
import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import { PARENT_TYPE, TASK_TYPES, type TaskType } from "../hierarchy.js";
import type { Task } from "../store.js";
import { theme } from "./theme.js";

// A plain task, or one of the typed cards.
export type CardKind = TaskType | "task";

export const CARD_KINDS: readonly CardKind[] = ["task", ...TASK_TYPES];

export type NewCardField = "type" | "title" | "parent" | "create" | "cancel";

export function parentTypeOf(kind: CardKind): TaskType | null {
  return kind === "task" ? null : PARENT_TYPE[kind];
}

// The fields Tab visits, in order. Only stories and issues have a parent.
export function newCardFields(kind: CardKind): NewCardField[] {
  return ["type", "title", ...(parentTypeOf(kind) === null ? [] : (["parent"] as const)), "create", "cancel"];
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
  kind,
  title,
  onTitleChange,
  onSubmit,
  parent,
  fields,
  columnLabel,
}: {
  focus: NewCardField;
  kind: CardKind;
  title: string;
  onTitleChange: (text: string) => void;
  onSubmit: () => void;
  parent: Task | undefined;
  fields: NewCardField[];
  columnLabel: string;
}): ReactElement {
  const parentType = parentTypeOf(kind);
  return (
    <Box borderStyle="round" borderColor={theme.accent} flexDirection="column" paddingX={1}>
      <Text bold>
        New card in {columnLabel}
      </Text>
      <Row label="Type" focused={focus === "type"}>
        {CARD_KINDS.map((candidate) => (
          <Text key={candidate} inverse={candidate === kind} color={candidate === kind ? theme.accent : undefined}>
            {` ${candidate} `}
          </Text>
        ))}
      </Row>
      <Row label="Title" focused={focus === "title"}>
        <TextInput value={title} onChange={onTitleChange} onSubmit={onSubmit} focus={focus === "title"} placeholder={`${kind} title`} />
      </Row>
      {fields.includes("parent") && parentType !== null && (
        <Row label="Parent" focused={focus === "parent"}>
          <Text>{parent ? `‹ #${parent.id} ${parent.text} ›` : `‹ no ${parentType} ›`}</Text>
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
