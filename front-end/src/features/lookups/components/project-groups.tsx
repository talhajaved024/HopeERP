"use client";

import { useId, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronRight, MoreHorizontal, Pencil, Plus } from "lucide-react";
import type { LookupItem, LookupItemUpdate, ProjectSeriesInfo } from "@hope/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProjectTypeDialog } from "@/features/lazy-forms";
import type { TypeTarget } from "./project-type-dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { toastProblem } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import { lookupItemsKey, updateLookupItem } from "../api";

interface Controls {
  edit: () => void;
  toggle: () => void;
  up?: () => void;
  down?: () => void;
  busy: boolean;
}

function Actions({ item, controls }: { item: LookupItem; controls: Controls }) {
  const { up, down, edit, toggle, busy } = controls;
  const action = item.isActive ? "Switch off" : "Switch on";
  return (
    <>
      <div className="hidden items-center gap-1 md:flex">
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!up || busy}
          onClick={up}
          aria-label={`Move ${item.label} up`}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!down || busy}
          onClick={down}
          aria-label={`Move ${item.label} down`}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={edit}
          disabled={busy}
          aria-label={`Edit ${item.label}`}
        >
          <Pencil aria-hidden="true" />
          Edit
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={toggle}
          disabled={busy}
          aria-label={action + " " + item.label}
        >
          {action}
        </Button>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            aria-label={"Actions for " + item.label}
            disabled={busy}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={edit}>Edit</DropdownMenuItem>
          <DropdownMenuItem disabled={!up} onSelect={up}>
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!down} onSelect={down}>
            Move down
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={toggle}>{action}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function Row({
  item,
  children,
  controls,
}: {
  item: LookupItem;
  children: ReactNode;
  controls?: Controls;
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 sm:gap-4 sm:px-4">
      {children}
      <Badge tone={item.isActive ? "success" : "neutral"}>
        {item.isActive ? "In use" : "Switched off"}
      </Badge>
      {controls && <Actions item={item} controls={controls} />}
    </div>
  );
}

type Change = { code: string; patch: LookupItemUpdate };

export function ProjectGroups({
  projects,
  series,
  types,
  readOnly,
  onEdit,
}: {
  projects: LookupItem[];
  series: ProjectSeriesInfo[];
  types: LookupItem[];
  readOnly: boolean;
  onEdit: (item: LookupItem) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [target, setTarget] = useState<TypeTarget | null>(null);
  const client = useQueryClient();
  const router = useRouter();
  const groups = new Map<string | null, LookupItem[]>();
  for (const type of types) {
    const list = groups.get(type.projectCode) ?? [];
    list.push(type);
    groups.set(type.projectCode, list);
  }
  const serialLabel = (type: LookupItem) => {
    const prefix = series.find((row) => row.code === type.serialSeries)?.prefix;
    return prefix ? (
      <Badge className="ms-2 font-mono" tone="info">
        {prefix}
      </Badge>
    ) : null;
  };
  const unlinked = groups.get(null) ?? [];
  const change = useMutation({
    mutationFn: async ({
      list,
      edits,
    }: {
      list: "project_names" | "project_types";
      edits: Change[];
    }) => {
      for (const edit of edits) await updateLookupItem(list, edit.code, edit.patch);
    },
    onSettled: (_data, _error, { list }) => {
      router.refresh();
      return client.invalidateQueries({ queryKey: lookupItemsKey(list) });
    },
    onError: (error) => toastProblem(error, "Couldn't save the change"),
  });
  function controls(
    list: "project_names" | "project_types",
    siblings: LookupItem[],
    item: LookupItem,
    index: number,
  ): Controls | undefined {
    if (readOnly) return;
    function move(by: number) {
      const other = siblings[index + by];
      if (!other) return;
      // Moving a type between groups can leave gaps. Swap the actual positions.
      const edits = [
        { code: item.code, patch: { sortOrder: other.sortOrder } },
        { code: other.code, patch: { sortOrder: item.sortOrder } },
      ];
      if (item.sortOrder === other.sortOrder) {
        // Restore distinct positions for a list with a tied order.
        const ordered = siblings.slice();
        ordered[index] = other;
        ordered[index + by] = item;
        change.mutate({
          list,
          edits: ordered.flatMap((entry, sortOrder) =>
            entry.sortOrder === sortOrder ? [] : [{ code: entry.code, patch: { sortOrder } }],
          ),
        });
      } else change.mutate({ list, edits });
    }
    return {
      busy: change.isPending,
      up: index > 0 ? () => move(-1) : undefined,
      down: index < siblings.length - 1 ? () => move(1) : undefined,
      edit: () => (list === "project_names" ? onEdit(item) : setTarget({ type: item })),
      toggle: () =>
        change.mutate({ list, edits: [{ code: item.code, patch: { isActive: !item.isActive } }] }),
    };
  }
  return (
    <>
      {unlinked.length > 0 && (
        <section className="border-t border-border px-4 py-3" aria-label="Not linked yet">
          <h3 className="font-display text-sm font-semibold">Not linked yet</h3>
          <p className="text-sm text-muted">
            These types don&apos;t belong to a project yet, so the project form doesn&apos;t offer
            them.
          </p>
          {unlinked.map((type) => (
            <div key={type.code} className="mt-2 flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-words">
                {type.label}
                {serialLabel(type)}
                {!type.isActive && " (switched off)"}
              </span>
              {!readOnly && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setTarget({ type })}
                  aria-label={"Choose project for " + type.label}
                >
                  Choose project
                </Button>
              )}
            </div>
          ))}
        </section>
      )}
      {projects.map((project, i) => {
        const children = groups.get(project.code) ?? [];
        const open = Object.hasOwn(expanded, project.code)
          ? expanded[project.code]
          : children.length > 0;
        const region = id + "-" + project.code;
        return (
          <section
            key={project.code}
            aria-label={project.label}
            className="border-t border-border text-sm"
          >
            <Row item={project} controls={controls("project_names", projects, project, i)}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={region}
                onClick={() => setExpanded((prev) => ({ ...prev, [project.code]: !open }))}
                className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-sm text-start hover:text-primary-text"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn("size-4 shrink-0", open && "rotate-90")}
                />
                <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
                  <span className="min-w-0 font-semibold break-words">{project.label}</span>
                  <span className="shrink-0 text-xs text-muted">
                    {children.length === 0
                      ? "No types"
                      : children.length === 1
                        ? "1 type"
                        : children.length + " types"}
                  </span>
                </span>
              </button>
            </Row>
            <div id={region} hidden={!open} className="ms-4 border-s-2 border-border pb-2 sm:ms-6">
              {!children.length && (
                <p className="px-3 py-2 text-sm text-muted">
                  No types yet. Projects with this name are saved without a type.
                </p>
              )}
              {!project.isActive && children.length > 0 && (
                <p className="px-3 py-1 text-xs text-muted break-words">
                  Not offered while {project.label} is switched off
                </p>
              )}
              {children.map((type, j) => (
                <Row
                  key={type.code}
                  item={type}
                  controls={controls("project_types", children, type, j)}
                >
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words",
                      (!type.isActive || !project.isActive) && "text-muted",
                    )}
                  >
                    {type.label}
                    {serialLabel(type)}
                  </span>
                </Row>
              ))}
              {!readOnly && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ms-2 text-primary-text"
                  onClick={() => setTarget({ project })}
                  aria-label={"Add type to " + project.label}
                >
                  <Plus aria-hidden="true" />
                  Add type
                </Button>
              )}
            </div>
          </section>
        );
      })}
      {target && !readOnly && (
        <ProjectTypeDialog
          series={series}
          projects={projects}
          target={target}
          onClose={(saved) => {
            const code = saved?.projectCode;
            if (code) setExpanded((prev) => ({ ...prev, [code]: true }));
            setTarget(null);
          }}
        />
      )}
    </>
  );
}
