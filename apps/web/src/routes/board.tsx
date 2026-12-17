import { createFileRoute, redirect } from "@tanstack/react-router";

// The board used to live here; it's the home page now. Keeps old links and bookmarks working.
export const Route = createFileRoute("/board")({
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});
