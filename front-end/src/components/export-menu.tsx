"use client";

import { browserViewPrefix } from "@/lib/view-as";
import { useState } from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { CSRF_HEADER, type ExportFormat, type ExportResource } from "@hope/shared";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { redirectToLogin, refreshSession } from "@/lib/bff-client";
import { getCsrfToken } from "@/lib/csrf";
import { toastProblem } from "@/lib/form-errors";
import { ApiError, networkProblem, readErrorResponse } from "@/lib/problem";

type Filters = Record<string, string | number | null | undefined>;

function request(resource: ExportResource, format: ExportFormat, filters: Record<string, string>): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  const csrf = getCsrfToken();
  if (csrf) headers.set(CSRF_HEADER, csrf);
  return fetch(`/bff${browserViewPrefix()}/exports/${resource}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ format, filters }),
    credentials: "same-origin",
    cache: "no-store",
  });
}

/**
 * Asks the API for the file (it applies the same filters as the list on screen and neutralises
 * spreadsheet formulas), then hands the bytes to the browser as a download.
 */
async function downloadExport(resource: ExportResource, format: ExportFormat, filters: Filters): Promise<void> {
  const active = Object.fromEntries(
    Object.entries(filters)
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([key, value]) => [key, String(value)]),
  );
  let response: Response;
  try {
    response = await request(resource, format, active);
    if (response.status === 401 && (await refreshSession())) response = await request(resource, format, active);
  } catch {
    throw new ApiError(networkProblem());
  }
  if (response.status === 401) redirectToLogin();
  if (!response.ok) throw await readErrorResponse(response);

  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `${resource}.${format}`;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

interface ExportMenuProps {
  resource: ExportResource;
  /** The filters currently applied to the list; empty values are ignored. */
  filters: Filters;
}

/** "Export" for a filtered list (docs/01-frontend.md §4). Hidden without the `exports:run` permission. */
export function ExportMenu({ resource, filters }: ExportMenuProps) {
  const allowed = useCan("exports:run");
  const [busy, setBusy] = useState(false);
  if (!allowed) return null;

  const run = (format: ExportFormat) => {
    setBusy(true);
    downloadExport(resource, format, filters)
      .then(() => toast.success("Export downloaded", { description: "It contains the rows matching the current filters." }))
      .catch((error: unknown) => toastProblem(error, "Couldn't export"))
      .finally(() => setBusy(false));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" loading={busy}>
          <Download aria-hidden="true" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => run("csv")}>
          <FileText aria-hidden="true" />
          CSV
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("xlsx")}>
          <FileSpreadsheet aria-hidden="true" />
          Excel (.xlsx)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
