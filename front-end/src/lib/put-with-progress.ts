/** PUT with progress (fetch cannot report upload progress, and a 100 MB video takes a while). */
export function putWithProgress(url: string, body: Blob, contentType: string, onProgress: (percent: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    // Storage is another origin: no cookies.
    request.withCredentials = false;
    request.setRequestHeader("content-type", contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`the upload was refused (${request.status})`));
    request.onerror = () => reject(new Error("the upload was interrupted"));
    signal?.throwIfAborted();
    const abort = () => request.abort();
    signal?.addEventListener("abort", abort, { once: true });
    request.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
    request.onloadend = () => signal?.removeEventListener("abort", abort);
    request.send(body);
  });
}
