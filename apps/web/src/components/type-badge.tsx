import { cn } from "~/lib/utils";
import type { TaskType } from "~/server/hierarchy";

// Epics stand out in the accent colour, issues recede; stories sit in between.
const TYPE_COLOR: Record<TaskType, string> = {
  epic: "text-accent",
  story: "text-foreground",
  issue: "text-muted-foreground",
};

export function TypeBadge({ type }: { type: TaskType }) {
  return <span className={cn("mr-1.5 text-[0.8em] tracking-wide uppercase", TYPE_COLOR[type])}>{type}</span>;
}
