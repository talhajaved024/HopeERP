"use client";

import { useState } from "react";
import type { ProjectSeries, ProjectSeriesInfo } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { SetNumber } from "@/features/lazy-forms";

const descriptions: Record<ProjectSeries, string> = {
  H: "H-Full and H-Half",
  M: "M-Full and M-Half",
  S: "Solar",
};
const missing = "Not entered yet";

export function ProjectSerials({
  series,
  readOnly,
}: {
  series: ProjectSeriesInfo[];
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState<ProjectSeriesInfo | null>(null);
  return (
    <section aria-label="Project serials" className="border-t border-border px-4 py-3">
      <h3 className="font-display text-sm font-semibold text-heading">Project serials</h3>
      <ul className="mt-2 divide-y divide-border rounded-input border border-border">
        {series.map((row) => (
          <li
            key={row.code}
            className="grid grid-cols-[1fr_auto] items-center gap-2 px-3 py-2 text-sm md:grid-cols-[minmax(10rem,1.5fr)_1fr_1fr_auto]"
          >
            <div className="flex flex-wrap items-baseline gap-x-2">
              <CodeText className="font-semibold text-primary-text">{row.prefix}</CodeText>
              <span className="text-xs">{descriptions[row.code]}</span>
            </div>
            <div className="col-span-2 grid grid-cols-2 gap-2 md:contents">
              <div>
                <p className="text-xs text-muted">Last number used</p>
                <span className="tabular-nums">{row.lastNumber ?? missing}</span>
              </div>
              <div>
                <p className="text-xs text-muted">Next serial</p>
                {row.nextSerial ? <CodeText>{row.nextSerial}</CodeText> : missing}
              </div>
            </div>
            {!readOnly && (
              <Button
                size="sm"
                variant="secondary"
                className="col-start-2 row-start-1 md:col-auto md:row-auto"
                aria-label={"Set number for " + row.prefix}
                onClick={() => setEditing(row)}
              >
                Set number
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editing && !readOnly && (
        <SetNumber
          description={descriptions[editing.code]}
          series={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
