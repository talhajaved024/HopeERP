import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

const size = 50;

// The message endpoints return the full lists. Keep the number of mounted controls bounded.
export function Paged<T>({ items, children }: { items: T[]; children: (page: T[]) => ReactNode }) {
  const [index, setIndex] = useState(0);
  const page = Math.min(index, Math.max(0, Math.ceil(items.length / size) - 1));
  const start = page * size;
  return (
    <>
      {children(items.slice(start, start + size))}
      {items.length > size && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <Button size="sm" variant="secondary" disabled={!page} onClick={() => setIndex(page - 1)}>
            Previous
          </Button>
          <span>
            {start + 1}–{Math.min(start + size, items.length)} of {items.length}
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={start + size >= items.length}
            onClick={() => setIndex(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}
