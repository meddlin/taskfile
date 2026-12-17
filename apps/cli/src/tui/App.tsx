import { useMemo, useState, type ReactElement } from "react";
import { useApp, useInput, useWindowSize } from "ink";
import { Frame } from "./Frame.js";
import { BoardPage } from "./BoardPage.js";
import { SettingsPage } from "./SettingsPage.js";
import { SnapshotsModal } from "./SnapshotsModal.js";
import { SnapshotDetailView } from "./SnapshotDetailView.js";
import { BackgroundLayer, type GraphicsSupport } from "./BackgroundLayer.js";
import { loadBackgroundImage, type BackgroundImage } from "./backgroundImage.js";
import { fitFrameToWindow } from "./frameSize.js";
import { PAGES, type Page } from "./Sidebar.js";
import { loadSettings, type Settings } from "../settings.js";
import { computeProgress, loadBoardTasks } from "../store.js";
import {
  deleteSnapshot,
  listSnapshots,
  loadSnapshotDetail,
  type SnapshotDetail,
  type SnapshotSummary,
} from "../snapshots.js";

type Mode = "normal" | "snapshots";
type Focus = "nav" | "content";

const NAV_HINT = "↑/↓ cycle pages · ←/→ switch focus · Tab switch · h snapshots · q quit";
const SNAPSHOT_MODAL_HINT = "↑/k ↓/j select · enter/space view · d delete · esc close";
const SNAPSHOT_CONFIRM_DELETE_HINT = "y confirm delete · n/esc cancel";
const VIEW_SNAPSHOT_HINT = "esc/h back to live view";

export function App({ graphics = "none" }: { graphics?: GraphicsSupport } = {}): ReactElement {
  const { exit } = useApp();
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const frameSize = fitFrameToWindow(settings, useWindowSize());
  const background = useMemo<{ image?: BackgroundImage; notice?: string }>(() => {
    if (settings.backgroundImage === null) return {};
    try {
      const image = loadBackgroundImage(settings.backgroundImage);
      return graphics === "kitty"
        ? { image }
        : { image, notice: "This terminal doesn't support kitty graphics; showing a low-fidelity backdrop." };
    } catch (error) {
      return { notice: error instanceof Error ? error.message : String(error) };
    }
  }, [settings.backgroundImage, graphics]);
  const [page, setPage] = useState<Page>("board");
  const [mode, setMode] = useState<Mode>("normal");
  const [focus, setFocus] = useState<Focus>("content");
  const [navLocked, setNavLocked] = useState(false);
  const [message, setMessage] = useState<string | undefined>(background.notice);
  const [hint, setHint] = useState<string>("");
  const [progress, setProgress] = useState<{ done: number; total: number }>(() => {
    const { done, total } = computeProgress(loadBoardTasks());
    return { done, total };
  });
  const [snapshotSummaries, setSnapshotSummaries] = useState<SnapshotSummary[]>([]);
  const [snapshotSelectedIndex, setSnapshotSelectedIndex] = useState(0);
  const [snapshotModalMode, setSnapshotModalMode] = useState<"list" | "confirm-delete">("list");
  const [pendingDeleteSnapshotId, setPendingDeleteSnapshotId] = useState<number | undefined>(undefined);
  const [viewingSnapshot, setViewingSnapshot] = useState<SnapshotDetail | undefined>(undefined);

  function cyclePage(delta: number): void {
    const nextIndex = (PAGES.indexOf(page) + delta + PAGES.length) % PAGES.length;
    setPage(PAGES[nextIndex]!);
  }

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      exit();
      return;
    }

    if (viewingSnapshot) {
      if (key.escape || input === "h") {
        setViewingSnapshot(undefined);
        setHint(NAV_HINT);
      }
      return;
    }

    if (mode === "snapshots") {
      if (snapshotModalMode === "confirm-delete") {
        if (input === "y" || input === "d" || key.return) {
          if (pendingDeleteSnapshotId !== undefined) {
            deleteSnapshot(pendingDeleteSnapshotId);
            const next = listSnapshots();
            setSnapshotSummaries(next);
            setSnapshotSelectedIndex((index) => Math.min(index, Math.max(next.length - 1, 0)));
          }
          setPendingDeleteSnapshotId(undefined);
          setSnapshotModalMode("list");
          setHint(SNAPSHOT_MODAL_HINT);
        } else if (input === "n" || key.escape) {
          setPendingDeleteSnapshotId(undefined);
          setSnapshotModalMode("list");
          setHint(SNAPSHOT_MODAL_HINT);
        }
        return;
      }

      if (key.escape) {
        setMode("normal");
        setHint(NAV_HINT);
        return;
      }

      if (key.upArrow || input === "k") {
        setSnapshotSelectedIndex((index) => Math.max(index - 1, 0));
        return;
      }

      if (key.downArrow || input === "j") {
        setSnapshotSelectedIndex((index) => Math.min(index + 1, snapshotSummaries.length - 1));
        return;
      }

      if (input === " " || key.return) {
        const summary = snapshotSummaries[snapshotSelectedIndex];
        if (summary) {
          const detail = loadSnapshotDetail(summary.id);
          if (detail) {
            setViewingSnapshot(detail);
            setMode("normal");
            setHint(VIEW_SNAPSHOT_HINT);
          }
        }
        return;
      }

      if (input === "d" || input === "x") {
        const summary = snapshotSummaries[snapshotSelectedIndex];
        if (summary) {
          setPendingDeleteSnapshotId(summary.id);
          setSnapshotModalMode("confirm-delete");
          setHint(SNAPSHOT_CONFIRM_DELETE_HINT);
        }
        return;
      }

      return;
    }

    if (navLocked) {
      return;
    }

    if (input === "h") {
      setMessage(undefined);
      setSnapshotSummaries(listSnapshots());
      setSnapshotSelectedIndex(0);
      setSnapshotModalMode("list");
      setMode("snapshots");
      setHint(SNAPSHOT_MODAL_HINT);
      return;
    }

    if (key.tab) {
      setMessage(undefined);
      cyclePage(key.shift ? -1 : 1);
      return;
    }

    if (key.leftArrow) {
      setFocus("nav");
      setHint(NAV_HINT);
      return;
    }

    if (key.rightArrow) {
      setFocus("content");
      return;
    }

    if (focus === "nav") {
      if (key.upArrow) {
        setMessage(undefined);
        cyclePage(-1);
        return;
      }

      if (key.downArrow) {
        setMessage(undefined);
        cyclePage(1);
        return;
      }
    }
  });

  return (
    <Frame
      message={message}
      hint={hint}
      width={frameSize.width}
      height={frameSize.height}
      activePage={page}
      progress={progress}
      progressAnimated={settings.progressAnimation}
      navFocused={focus === "nav"}
      snapshotDate={viewingSnapshot?.date}
      background={background.image ? "default" : settings.background}
      backdrop={
        background.image ? (
          <BackgroundLayer image={background.image} graphics={graphics} width={frameSize.width} height={frameSize.height} />
        ) : undefined
      }
    >
      <BoardPage
        visible={!viewingSnapshot && mode === "normal" && page === "board"}
        active={!viewingSnapshot && mode === "normal" && page === "board" && focus === "content"}
        setMessage={setMessage}
        onHintChange={setHint}
        onNavLockChange={setNavLocked}
        onProgressChange={setProgress}
      />
      <SettingsPage
        visible={!viewingSnapshot && mode === "normal" && page === "settings"}
        active={!viewingSnapshot && mode === "normal" && page === "settings" && focus === "content"}
        settings={settings}
        backgroundNotice={background.notice}
        onSettingsChange={setSettings}
        setMessage={setMessage}
        onNavLockChange={setNavLocked}
        onHintChange={setHint}
      />
      {viewingSnapshot && <SnapshotDetailView detail={viewingSnapshot} />}
      {mode === "snapshots" && (
        <SnapshotsModal
          summaries={snapshotSummaries}
          selectedIndex={snapshotSelectedIndex}
          modalMode={snapshotModalMode}
          pendingDeleteId={pendingDeleteSnapshotId}
        />
      )}
    </Frame>
  );
}
