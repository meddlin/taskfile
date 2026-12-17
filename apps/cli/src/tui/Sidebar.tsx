import type { ReactElement } from "react";
import { Box, Text } from "ink";
import { theme } from "./theme.js";

export type Page = "board" | "settings";

export const PAGES: readonly Page[] = ["board", "settings"];

function NavRow({ label, active, contentWidth }: { label: string; active: boolean; contentWidth: number }): ReactElement {
  const truncated = label.length > contentWidth ? `${label.slice(0, Math.max(contentWidth - 1, 0))}…` : label;
  const row = ` ${truncated}`.padEnd(contentWidth, " ");
  return (
    <Text backgroundColor={active ? theme.navHighlightBg : undefined} color={active ? theme.navHighlightFg : undefined} bold={active}>
      {row}
    </Text>
  );
}

export function Sidebar({
  width,
  activePage,
  focused,
}: {
  width: number;
  activePage: Page;
  focused: boolean;
}): ReactElement {
  const contentWidth = width - 1; // 1 column reserved for the right border

  return (
    <Box
      flexDirection="column"
      width={width}
      flexGrow={1}
      borderStyle="single"
      borderColor={focused ? theme.accent : undefined}
      borderTop={false}
      borderBottom={false}
      borderLeft={false}
    >
      <NavRow label="Board" active={activePage === "board"} contentWidth={contentWidth} />
      <Box flexGrow={1} />
      <NavRow label="Settings" active={activePage === "settings"} contentWidth={contentWidth} />
    </Box>
  );
}
