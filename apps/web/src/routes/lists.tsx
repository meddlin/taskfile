import { createFileRoute, redirect } from "@tanstack/react-router";

// Lists were removed: everything is worked from the board now. Keeps old links and bookmarks working.
export const Route = createFileRoute("/lists")({
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});
