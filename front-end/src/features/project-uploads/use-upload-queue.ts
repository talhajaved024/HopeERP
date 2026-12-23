"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageStage } from "@hope/shared";
import { fileProblem, sendFile, uploadProblem, type Selection, type UploadTarget } from "./send-file";

interface Item extends Selection {
  id: string;
  state: "invalid" | "ready" | "queued" | "sending" | "failed";
  progress: number;
  error?: string;
}

export function useUploadQueue(target: UploadTarget) {
  const [items, setItems] = useState<Item[]>([]);
  const active = useRef(new Map<string, AbortController>());
  const busy = items.some(item => item.state === "queued" || item.state === "sending");

  function change(id: string, patch: Partial<Item>) {
    setItems(old => old.map(item => item.id === id ? { ...item, ...patch } : item));
  }

  function discard(id: string) {
    active.current.get(id)?.abort();
    setItems(old => old.filter(item => item.id !== id));
  }

  function choose(stage: ImageStage, files: File[]) {
    const additions = files.map((file): Item => {
      const error = fileProblem(file, stage);
      return {
        id: crypto.randomUUID(), stage, file, caption: "", progress: 0,
        ...(error ? { state: "invalid", error } : { state: "ready" }),
      };
    });
    setItems(old => [...old, ...additions]);
  }

  useEffect(() => {
    const controllers = active.current;
    return () => controllers.forEach(controller => controller.abort());
  }, []);

  useEffect(() => {
    if (!busy) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(() => {
    // Reserve each slot synchronously so a progress update cannot start a queued file twice.
    for (const item of items) {
      if (active.current.size >= 2) break;
      const { id } = item;
      if (item.state !== "queued" || active.current.has(id)) continue;
      const controller = new AbortController();
      active.current.set(id, controller);
      change(id, { state: "sending" });
      void sendFile(item, target, controller.signal, progress => change(id, { progress }))
        .finally(() => active.current.delete(id))
        .then(() => setItems(old => old.filter(row => row.id !== id)))
        .catch((error: unknown) => {
          // If the cancelled row has gone, still wake the queue to fill its slot.
          if (controller.signal.aborted) setItems(old => [...old]);
          else change(id, { state: "failed", error: uploadProblem(error) });
        });
    }
  }, [items, target]);

  function send(id?: string) {
    setItems(old => old.map(item => (id ? item.id === id : item.state === "ready")
      ? { ...item, state: "queued", error: undefined, progress: 0 } : item));
  }
  return { items, choose, send, discard, change };
}
