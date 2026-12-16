export function runningVersion() {
  return process.env.NEXT_PUBLIC_APP_VERSION?.trim() || "dev";
}

export function isChunkFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return (
    (error instanceof Error && error.name === "ChunkLoadError") ||
    /ChunkLoadError|Loading (?:CSS )?chunk .+ failed|Failed to load chunk|dynamically imported module|Importing a module script failed|Failed to fetch module script/i.test(
      message,
    )
  );
}

const CHECK_MS = 5 * 60_000;
const JITTER_MS = 30_000;

/** A failed deploy or an offline tab is not evidence of a new release. */
async function servedVersion(signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch("/bff/version", { cache: "no-store", credentials: "same-origin", signal });
    if (response.status !== 200) return null;
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("version" in body) || typeof body.version !== "string") return null;
    const version = body.version.trim();
    return version && version !== "dev" ? version : null;
  } catch {
    return null;
  }
}

/** One timer per tab. A newer check supersedes a slow response from an older server. */
export function watchVersion(running: string, onVersion: (version: string) => void, onChunk: () => void) {
  if (!running || running === "dev") return;
  let timer: number | undefined;
  let request: AbortController | undefined;

  function check() {
    window.clearTimeout(timer);
    request?.abort();
    if (document.visibilityState !== "visible") return;
    const controller = new AbortController();
    request = controller;
    void servedVersion(controller.signal).then((version) => {
      if (version && !controller.signal.aborted) onVersion(version);
    });
    timer = window.setTimeout(check, CHECK_MS + Math.round((Math.random() * 2 - 1) * JITTER_MS));
  }

  function failed(event: ErrorEvent | PromiseRejectionEvent) {
    const reason = "reason" in event ? event.reason : (event.error ?? event.message);
    if (isChunkFailure(reason)) onChunk();
  }

  check();
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
  window.addEventListener("error", failed);
  window.addEventListener("unhandledrejection", failed);
  return () => {
    window.clearTimeout(timer);
    request?.abort();
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("online", check);
    window.removeEventListener("error", failed);
    window.removeEventListener("unhandledrejection", failed);
  };
}
