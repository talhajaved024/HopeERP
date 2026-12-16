"use client";

import { useState } from "react";

/**
 * True from the first render in which `flag` is true, and for ever after.
 *
 * Used to mount a lazily loaded sheet or dialog on first open: its code (and the form and
 * validation libraries behind it) is downloaded when someone actually opens it, then it stays
 * mounted so closing still animates and reopening is instant.
 */
export function useEver(flag: boolean): boolean {
  const [ever, setEver] = useState(flag);
  if (flag && !ever) setEver(true);
  return ever || flag;
}
