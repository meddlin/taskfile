import type { ReactElement } from "react";
import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import { MultilineInput } from "./MultilineInput.js";
import { theme } from "./theme.js";

export type EditFocus = "input" | "description" | "priority" | "save" | "cancel";

export const EDIT_FOCUS_ORDER: EditFocus[] = ["input", "description", "priority", "save", "cancel"];

export const EDIT_HINT = "tab next field · enter save (newline in description) · ctrl+s save · space toggle priority · esc cancel";

// Next field for Tab / Shift+Tab.
export function cycleEditFocus(current: EditFocus, shift: boolean): EditFocus {
  const delta = shift ? -1 : 1;
  const index = (EDIT_FOCUS_ORDER.indexOf(current) + delta + EDIT_FOCUS_ORDER.length) % EDIT_FOCUS_ORDER.length;
  return EDIT_FOCUS_ORDER[index]!;
}

export function EditTaskModal({
  value,
  onChange,
  description,
  onDescriptionChange,
  onSubmit,
  focus,
  priority,
}: {
  value: string;
  onChange: (text: string) => void;
  description: string;
  onDescriptionChange: (text: string) => void;
  onSubmit: () => void;
  focus: EditFocus;
  priority: boolean;
}): ReactElement {
  return (
    <Box borderStyle="round" borderColor={theme.accent} flexDirection="column" paddingX={1}>
      <Text>Title:</Text>
      <TextInput value={value} onChange={onChange} onSubmit={onSubmit} focus={focus === "input"} />
      <Box marginTop={1}>
        <Text inverse={focus === "description"}>Description:</Text>
      </Box>
      <MultilineInput
        value={description}
        onChange={onDescriptionChange}
        focus={focus === "description"}
        placeholder="(none, tab here to write one)"
      />
      <Box marginTop={1}>
        <Text inverse={focus === "priority"}> [{priority ? "★" : " "}] Priority </Text>
      </Box>
      <Box marginTop={1}>
        <Text inverse={focus === "save"}> [Save] </Text>
        <Text>  </Text>
        <Text inverse={focus === "cancel"}> [Cancel] </Text>
      </Box>
    </Box>
  );
}
