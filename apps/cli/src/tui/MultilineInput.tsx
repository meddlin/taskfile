import { useState, type ReactElement } from "react";
import { Text, useInput } from "ink";
import { deleteBackward, insertText, moveCursor, type TextState } from "./textEditing.js";

// A small multi-line text field: Enter adds a line break, arrows move the cursor. Tab, Esc and
// Ctrl shortcuts are left to the surrounding form (save, cancel, change field).
export function MultilineInput({
  value,
  onChange,
  focus,
  placeholder = "",
}: {
  value: string;
  onChange: (value: string) => void;
  focus: boolean;
  placeholder?: string;
}): ReactElement {
  const [cursor, setCursor] = useState(value.length);
  const current: TextState = { value, cursor: Math.min(cursor, value.length) };

  function apply(next: TextState): void {
    setCursor(next.cursor);
    if (next.value !== value) onChange(next.value);
  }

  useInput(
    (input, key) => {
      if (key.tab || key.escape || key.ctrl || key.meta) return;
      if (key.leftArrow) apply(moveCursor(current, "left"));
      else if (key.rightArrow) apply(moveCursor(current, "right"));
      else if (key.upArrow) apply(moveCursor(current, "up"));
      else if (key.downArrow) apply(moveCursor(current, "down"));
      else if (key.backspace || key.delete) apply(deleteBackward(current));
      else if (key.return) apply(insertText(current, "\n"));
      else if (input.length > 0) apply(insertText(current, input));
    },
    { isActive: focus },
  );

  if (value.length === 0 && !focus) {
    return <Text dimColor>{placeholder}</Text>;
  }

  if (!focus) {
    return <Text>{value}</Text>;
  }

  // Draw the cursor as an inverted cell; at a line break or the end it sits on a blank.
  const before = value.slice(0, current.cursor);
  const under = value[current.cursor];
  const after = value.slice(current.cursor + 1);
  return (
    <Text>
      {before}
      <Text inverse>{under === undefined || under === "\n" ? " " : under}</Text>
      {under === "\n" ? "\n" : ""}
      {after}
    </Text>
  );
}
