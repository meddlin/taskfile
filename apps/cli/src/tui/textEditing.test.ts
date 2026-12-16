import { describe, expect, it } from "vitest";
import { deleteBackward, insertText, moveCursor, type TextState } from "./textEditing.js";

// "ab|c" style notation: the bar marks the cursor.
function state(marked: string): TextState {
  const cursor = marked.indexOf("|");
  return { value: marked.replace("|", ""), cursor };
}

function mark({ value, cursor }: TextState): string {
  return value.slice(0, cursor) + "|" + value.slice(cursor);
}

describe("insertText", () => {
  it("inserts at the cursor and turns Enter into a newline", () => {
    expect(mark(insertText(state("ab|c"), "X"))).toBe("abX|c");
    expect(mark(insertText(state("ab|"), "\r"))).toBe("ab\n|");
    expect(mark(insertText(state("|"), "one\r\ntwo"))).toBe("one\ntwo|");
  });
});

describe("deleteBackward", () => {
  it("removes the character before the cursor, including line breaks", () => {
    expect(mark(deleteBackward(state("ab|c")))).toBe("a|c");
    expect(mark(deleteBackward(state("ab\n|c")))).toBe("ab|c");
    expect(mark(deleteBackward(state("|abc")))).toBe("|abc");
  });
});

describe("moveCursor", () => {
  it("moves left and right within bounds", () => {
    expect(mark(moveCursor(state("|ab"), "left"))).toBe("|ab");
    expect(mark(moveCursor(state("a|b"), "right"))).toBe("ab|");
    expect(mark(moveCursor(state("ab|"), "right"))).toBe("ab|");
  });

  it("keeps the column when moving between lines, clamping to shorter lines", () => {
    expect(mark(moveCursor(state("abcd\nef|gh"), "up"))).toBe("ab|cd\nefgh");
    expect(mark(moveCursor(state("abc|d\nx"), "down"))).toBe("abcd\nx|");
    expect(mark(moveCursor(state("a\n\nabc|"), "up"))).toBe("a\n|\nabc");
  });

  it("goes to the start or end when there is no line above or below", () => {
    expect(mark(moveCursor(state("ab|c\nd"), "up"))).toBe("|abc\nd");
    expect(mark(moveCursor(state("abc\nd|ef"), "down"))).toBe("abc\ndef|");
  });
});
