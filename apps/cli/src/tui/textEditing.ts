// Pure editing operations behind the multi-line description field. `cursor` is an offset into
// `value`, between characters (0 = before the first, value.length = after the last).
export interface TextState {
  value: string;
  cursor: number;
}

// Terminals send Enter (and pasted line breaks) as "\r"; store plain "\n" line endings.
export function insertText(state: TextState, text: string): TextState {
  const normalized = text.replace(/\r\n?/g, "\n");
  const value = state.value.slice(0, state.cursor) + normalized + state.value.slice(state.cursor);
  return { value, cursor: state.cursor + normalized.length };
}

export function deleteBackward(state: TextState): TextState {
  if (state.cursor === 0) return state;
  return {
    value: state.value.slice(0, state.cursor - 1) + state.value.slice(state.cursor),
    cursor: state.cursor - 1,
  };
}

function lineStarts(value: string): number[] {
  const starts = [0];
  for (let index = 0; index < value.length; index++) {
    if (value[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

// Up/down keep the column where possible and clamp to the end of a shorter line; moving up from
// the first line or down from the last goes to that line's start or end.
export function moveCursor(state: TextState, direction: "left" | "right" | "up" | "down"): TextState {
  const { value, cursor } = state;
  if (direction === "left") return { value, cursor: Math.max(cursor - 1, 0) };
  if (direction === "right") return { value, cursor: Math.min(cursor + 1, value.length) };

  const starts = lineStarts(value);
  let line = starts.length - 1;
  while (starts[line]! > cursor) line--;
  const column = cursor - starts[line]!;
  const target = direction === "up" ? line - 1 : line + 1;

  if (target < 0) return { value, cursor: 0 };
  if (target >= starts.length) return { value, cursor: value.length };

  const targetEnd = target + 1 < starts.length ? starts[target + 1]! - 1 : value.length;
  return { value, cursor: Math.min(starts[target]! + column, targetEnd) };
}
