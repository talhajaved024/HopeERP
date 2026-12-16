"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { chunkFallback } from "@/components/app-update";
import { useShellUi } from "@/components/shell/ui-store";

// The palette (cmdk + search) and the shortcut sheet are only needed once opened, so their
// code is fetched on first use instead of riding along with every page (performance budget,
// docs/01-frontend.md §1).
const CommandPalette = dynamic(
  () => import("@/components/shell/command-palette").then((m) => m.CommandPalette).catch(chunkFallback),
  { ssr: false },
);
const ShortcutsHelp = dynamic(
  () => import("@/components/shell/shortcuts-help").then((m) => m.ShortcutsHelp).catch(chunkFallback),
  { ssr: false },
);

export function ShellOverlays() {
  const paletteOpen = useShellUi((s) => s.paletteOpen);
  const shortcutsOpen = useShellUi((s) => s.shortcutsOpen);
  // Once opened they stay mounted, so closing animates and reopening is instant.
  const [paletteUsed, setPaletteUsed] = useState(false);
  const [shortcutsUsed, setShortcutsUsed] = useState(false);
  if (paletteOpen && !paletteUsed) setPaletteUsed(true);
  if (shortcutsOpen && !shortcutsUsed) setShortcutsUsed(true);

  return (
    <>
      {paletteUsed ? <CommandPalette /> : null}
      {shortcutsUsed ? <ShortcutsHelp /> : null}
    </>
  );
}
