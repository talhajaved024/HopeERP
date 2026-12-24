"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { useRef, useState, type KeyboardEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { ArrowLeft, ArrowRight, FileImage, Play } from "lucide-react";
import { MEDIA_CAPTION_MAX, uploadsApproveSchema, type ProjectUpload, type UploadsApprove } from "@hope/shared";
import Link from "@/components/shell/portal-link";
import { useCan } from "@/components/shell/session-context";
import { useLookups } from "@/components/shell/lookups-context";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { duration, MediaFrame } from "@/features/project-uploads/preview";
import { toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { formatDateTime } from "@/lib/format";
import { projectQueue } from "./api";
import { useDecision } from "./decisions";

function sender(item: ProjectUpload) {
  return item.vendor ? `${item.vendor.name}, ${item.vendor.vendorCode}` : item.uploadedByName ?? "A staff member";
}

function Details({ item }: { item: ProjectUpload }) {
  return (
    <div className="grid gap-1 text-xs text-muted [overflow-wrap:anywhere]">
      <p>{sender(item)}</p>
      <p>{formatDateTime(item.createdAt)}</p>
      {!item.fitsWhatsapp && <p className="font-medium text-fg">Too large for WhatsApp: shown in the portals only.</p>}
      {(item.failure || item.decisionNote) && <p className="whitespace-pre-wrap text-fg">{item.failure || item.decisionNote}</p>}
    </div>
  );
}

function Viewer({ item, move, close, decision }: {
  item: ProjectUpload; move: (step: number) => void; close: () => void; decision: ReturnType<typeof useDecision>;
}) {
  const writable = useCan("media:review") && item.status === "pending";
  const { statuses, statusLabel } = useLookups();
  const { register, control: formControl, handleSubmit, formState: { errors } } = useForm<UploadsApprove["items"][number]>({
    resolver: schemaResolver(uploadsApproveSchema.shape.items.element),
    defaultValues: { id: item.id, stage: item.stage, caption: item.caption ?? "" },
  });
  const approve = handleSubmit(values => decision.approve({ items: [{ ...values, caption: values.caption || null }] }));
  const reject = () => decision.reject({ items: [{ id: item.id }] });
  function key(event: KeyboardEvent) {
    if (decision.busy || decision.rejection || event.metaKey || event.altKey || event.ctrlKey || event.repeat) return;
    if ((event.target as HTMLElement).closest("input,select,textarea,video")) return;
    if (event.key === "ArrowRight") move(1);
    else if (event.key === "ArrowLeft") move(-1);
    else if (writable && event.key.toLowerCase() === "a") void approve();
    else if (writable && event.key.toLowerCase() === "r") reject();
    else return;
    event.preventDefault();
  }
  return (
    <Dialog open onOpenChange={() => !decision.busy && close()}>
      <DialogContent size="xl" onKeyDown={key} className="min-w-0 [overflow-wrap:anywhere]"
        onOpenAutoFocus={event => {
          event.preventDefault();
          (event.target as HTMLElement).focus();
        }}>
        <DialogHeader>
          <DialogTitle>{item.projectTitle} · {statusLabel(item.stage, "image_stage")}</DialogTitle>
          <DialogDescription>{item.kind === "video" ? "Video" : "Photo"} · {item.projectCode}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-3">
          <MediaFrame item={item} title={item.caption || item.projectTitle} />
          <Details item={item} />
          {writable ? (
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label="Stage" error={errors.stage?.message}>
                {control => <Controller
                  name="stage"
                  control={formControl}
                  render={({ field }) => (
                    <Select {...control} {...field}>
                      {statuses("image_stage").map((s) => (
                        <option value={s.code} key={s.code}>
                          {s.label}
                        </option>
                      ))}
                    </Select>
                  )}
                />}
              </Field>
              <Field label="Caption" optional error={errors.caption?.message}>
                {control => <Input {...control} {...register("caption")} maxLength={MEDIA_CAPTION_MAX} />}
              </Field>
            </div>
          ) : (
            <><StatusBadge kind="review_status" status={item.status} /><p className="whitespace-pre-wrap">{item.caption}</p></>
          )}
        </DialogBody>
        <DialogFooter className="flex-row flex-wrap items-center">
          <div className="me-auto flex gap-1">
            <Button size="icon" variant="secondary" aria-label="Previous file" disabled={decision.busy} onClick={() => move(-1)}><ArrowLeft aria-hidden /></Button>
            <Button size="icon" variant="secondary" aria-label="Next file" disabled={decision.busy} onClick={() => move(1)}><ArrowRight aria-hidden /></Button>
          </div>
          {writable && <>
            <Button variant="danger-ghost" disabled={decision.busy} onClick={reject}>Reject…</Button>
            <Button disabled={decision.busy} onClick={() => approve()}>Approve</Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function groupByProject(rows: ProjectUpload[]) {
  const groups = new Map<string, ProjectUpload[]>();
  for (const row of rows) {
    const group = groups.get(row.projectId) ?? [];
    group.push(row);
    groups.set(row.projectId, group);
  }
  return [...groups.values()];
}

export function MediaGrid({ rows, paged }: { rows: ProjectUpload[]; paged: boolean }) {
  const writable = useCan("media:review");
  const { statusLabel } = useLookups();
  const [opened, setOpened] = useState<string>();
  // Insertion order is the order sent to the API, even if the grid refreshes.
  const [selection, setSelection] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const groups = groupByProject(rows);
  const files = groups.flat();
  const current = files.find(item => item.id === opened);
  const decision = useDecision(decided => {
    if (decided && decided === opened) {
      setSelection(ids => ids.filter(id => id !== decided));
      const at = files.findIndex(file => file.id === decided);
      const remaining = [...files.slice(at + 1), ...files.slice(0, at)];
      setOpened(remaining.find(file => file.status === "pending")?.id);
      return;
    }
    setSelection([]);
    setOpened(undefined);
  });
  const busy = decision.busy || loading;
  const items = selection.map(id => ({ id }));

  function select(add: ProjectUpload[]) {
    const next = [...new Set([...selection, ...add.map(item => item.id)])];
    if (next.length > 50) toast.error("Choose at most 50 files at a time.");
    else setSelection(next);
  }

  async function selectGroup(group: ProjectUpload[]) {
    const id = group[0]!.projectId;
    if (!paged) return select(group.filter(item => item.status === "pending"));
    setLoading(true);
    try {
      // A project may cross page boundaries. Never silently approve a partial project.
      const page = await projectQueue(id, null, 50);
      if (page.nextCursor) toast.error("This project has more than 50 waiting files. Select smaller batches.");
      else select(page.data);
    } catch (error) {
      toastProblem(error);
    } finally {
      setLoading(false);
    }
  }

  function neighbour(id: string, step: number) {
    const index = files.findIndex(file => file.id === id);
    return files[(index + step + files.length) % files.length]!.id;
  }

  return (
    <div className="grid min-w-0 gap-5 p-4">
      {decision.conflict && <FormAlert>{decision.conflict}</FormAlert>}
      {writable && selection.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-input border border-border p-3">
          <p className="w-full text-sm">Files will be added in selection order.</p>
          <Button disabled={busy} onClick={() => decision.approve({ items })}>Approve {items.length}</Button>
          <Button disabled={busy} variant="danger-ghost" onClick={() => decision.reject({ items })}>Reject {items.length}…</Button>
          <Button disabled={busy} variant="secondary" onClick={() => setSelection([])}>Clear</Button>
        </div>
      )}
      {!rows.length && <p className="text-sm text-muted">No photos or videos match these filters.</p>}
      {groups.map(group => {
        const project = group[0]!;
        return (
          <section key={project.projectId} className="grid min-w-0 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-semibold [overflow-wrap:anywhere]">
                <Link className="text-primary-text hover:underline" href={"/projects/" + project.projectId}>
                  {project.projectTitle} <CodeText className="text-sm">{project.projectCode}</CodeText>
                </Link>
              </h2>
              {writable && group.some(item => item.status === "pending") && (
                <Button variant="secondary" disabled={busy} onClick={() => selectGroup(group)}>Select whole project</Button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {group.map(item => {
                const position = selection.indexOf(item.id);
                const label = statusLabel(item.stage, "image_stage") + (item.kind === "video" ? " video" : " photo");
                return (
                  <article key={item.id} className="min-w-0 rounded-card border border-border p-2.5">
                    <button type="button" className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-input bg-muted"
                      aria-label={`Open ${label} · ${item.caption || sender(item)}${item.durationSeconds != null ? " · " + duration(item.durationSeconds) : ""}`}
                      ref={node => { if (node) buttons.current.set(item.id, node); else buttons.current.delete(item.id); }}
                      onClick={() => setOpened(item.id)}
                      onKeyDown={event => {
                        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1, ArrowDown: 1 }[event.key];
                        if (!step) return;
                        event.preventDefault();
                        buttons.current.get(neighbour(item.id, step))?.focus();
                      }}>
                      {item.thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- short-lived private storage URL
                        <img loading="lazy" src={item.thumbUrl} alt="" className="absolute size-full object-cover" />
                      ) : <FileImage aria-hidden />}
                      {item.kind === "video" && (
                        <span className="absolute bottom-2 end-2 flex items-center gap-1 rounded bg-black/80 px-2 py-1 text-xs text-white tabular-nums">
                          <Play aria-hidden className="size-4" />{item.durationSeconds != null ? duration(item.durationSeconds) : "Video"}
                        </span>
                      )}
                    </button>
                    <div className="mt-2 grid gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <p className="text-sm font-semibold">{label}</p>
                        <StatusBadge kind="review_status" status={item.status} />
                      </div>
                      {item.caption && <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{item.caption}</p>}
                      <Details item={item} />
                      {writable && item.status === "pending" && (
                        <label className="flex min-h-9 items-center gap-2 border-t border-border pt-2 text-sm">
                          <Checkbox
                            aria-label={`${position < 0 ? "Select" : "Selected · " + (position + 1)} · ${label} · ${item.caption || sender(item)}`}
                            checked={position >= 0}
                            disabled={busy}
                            onCheckedChange={(checked) =>
                              checked ? select([item]) : setSelection(selection.filter((id) => id !== item.id))
                            }
                          />
                          {position < 0 ? "Select" : "Selected · " + (position + 1)}
                        </label>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {current && <Viewer key={current.id} item={current} decision={decision} move={step => setOpened(neighbour(current.id, step))} close={() => setOpened(undefined)} />}
      {decision.rejection}
    </div>
  );
}
