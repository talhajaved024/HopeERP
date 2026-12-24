"use client";

import { DatePicker } from "@/components/ui/date-picker";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Pencil, Plus, Undo2 } from "lucide-react";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  ANNOUNCEMENT_TITLE_MIN,
  type Announcement,
  type AnnouncementStatus,
} from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useReadOnly } from "@/components/shell/session-context";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { DISPLAY_TIME_ZONE, formatDate, formatDateTime } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { announcementsKey, createAnnouncement, fetchAnnouncements, updateAnnouncement, withdrawAnnouncement } from "@/features/announcements/api";

const STATUS: Record<AnnouncementStatus, { label: string; tone: BadgeTone }> = {
  live: { label: "Shown to donors", tone: "success" },
  expired: { label: "Ended", tone: "neutral" },
  withdrawn: { label: "Withdrawn", tone: "danger" },
};

/** Today in the club's time zone, as `YYYY-MM-DD`: the earliest "show until" date. */
function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DISPLAY_TIME_ZONE }).format(new Date());
}

type Errors = Partial<Record<"title" | "body" | "expiresOn", string>>;

/** Write a new announcement, or correct one that is published. `announcement` absent = new. */
function AnnouncementDialog({ announcement, audience, onClose }: { announcement?: Announcement; audience: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(announcement?.title ?? "");
  const [body, setBody] = useState(announcement?.body ?? "");
  const [expiresOn, setExpiresOn] = useState(announcement?.expiresOn ?? "");
  const [errors, setErrors] = useState<Errors>({});

  const save = useMutation({
    mutationFn: () => {
      const values = { title: title.trim(), body: body.trim(), expiresOn: expiresOn || null };
      return announcement ? updateAnnouncement(announcement.id, values) : createAnnouncement(values);
    },
    onSuccess: () => {
      toast.success(announcement ? "Announcement updated" : "Announcement published", {
        description: announcement ? undefined : "Donors see it the next time they open their portal.",
      });
      void queryClient.invalidateQueries({ queryKey: announcementsKey });
      onClose();
    },
    onError: (error) => {
      const fromApi: Errors = {};
      if (isApiError(error)) {
        for (const issue of error.problem.errors ?? []) {
          const path = issue.path.replace(/^body\./, "");
          if (path === "title" || path === "body" || path === "expiresOn") fromApi[path] = issue.message;
        }
      }
      if (Object.keys(fromApi).length > 0) setErrors(fromApi);
      else toastProblem(error, "Couldn't save the announcement");
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (title.trim().length < ANNOUNCEMENT_TITLE_MIN) found.title = `Enter a title of at least ${ANNOUNCEMENT_TITLE_MIN} characters`;
    if (body.trim().length === 0) found.body = "Write the message";
    // An unchanged past date is left alone, so an ended announcement can still be corrected.
    if (expiresOn && expiresOn < today() && expiresOn !== announcement?.expiresOn) found.expiresOn = "Choose today or a later date";
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent size="lg">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>{announcement ? "Edit announcement" : "New announcement"}</DialogTitle>
            <DialogDescription>
              {announcement
                ? "Donors see the new wording at once. Those who already read it are not asked to read it again."
                : `Published as soon as you save, to every donor with a portal account (${audience.toLocaleString("en-US")} today) and to those who sign up later.`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Title" required error={errors.title}>
              {(control) => (
                <Input
                  {...control}
                  autoFocus
                  autoComplete="off"
                  maxLength={ANNOUNCEMENT_TITLE_MAX}
                  placeholder="e.g. Ramadan ration drive starts 1 March"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              )}
            </Field>
            <Field
              label="Message"
              required
              error={errors.body}
              hint={`Plain text; line breaks are kept. ${body.length.toLocaleString("en-US")} of ${ANNOUNCEMENT_BODY_MAX.toLocaleString("en-US")} characters.`}
            >
              {(control) => <Textarea {...control} rows={8} maxLength={ANNOUNCEMENT_BODY_MAX} value={body} onChange={(event) => setBody(event.target.value)} />}
            </Field>
            <Field label="Show until" optional error={errors.expiresOn} hint="The last day donors see it. Leave empty to show it until you withdraw it.">
              {(control) => (
                <DatePicker {...control} min={today()} className="sm:w-56" value={expiresOn} onChange={next => setExpiresOn(next)} />
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {announcement ? "Save changes" : "Publish to donors"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Admin → Announcements: what the club tells its donors (permission `announcements:manage`). */
export function AnnouncementsView() {
  const readOnly = useReadOnly();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: announcementsKey, queryFn: ({ signal }) => fetchAnnouncements(signal) });
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [withdrawing, setWithdrawing] = useState<Announcement | null>(null);
  const items = query.data?.data ?? [];
  const audience = query.data?.audience ?? 0;

  const withdraw = useMutation({
    mutationFn: (id: string) => withdrawAnnouncement(id),
    onSuccess: () => {
      toast.success("Announcement withdrawn", { description: "Donors no longer see it." });
      void queryClient.invalidateQueries({ queryKey: announcementsKey });
      setWithdrawing(null);
    },
    onError: (error) => toastProblem(error, "Couldn't withdraw the announcement"),
  });

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Messages from the club to its donors. Every donor with a portal account sees them when they sign in."
        actions={
          readOnly ? null : (
            <Button onClick={() => setWriting(true)}>
              <Plus aria-hidden="true" />
              New announcement
            </Button>
          )
        }
      />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Published announcements</CardTitle>
            <CardDescription>
              {query.data
                ? `${audience.toLocaleString("en-US")} donor ${audience === 1 ? "account" : "accounts"} can sign in today. “Read by” counts the donors who marked an announcement as read.`
                : "Newest first."}
            </CardDescription>
          </div>
        </CardHeader>

        {query.isPending ? (
          <TableSkeleton rows={4} columns={5} label="announcements" />
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={Megaphone} title="No announcements yet" description="Write the first one; donors see it the next time they open their portal." />
        ) : (
          <TableContainer>
            <Table>
              <TableCaption>Published announcements</TableCaption>
              <TableHeader>
                <tr>
                  <TableHead>Announcement</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Published</TableHead>
                  <TableHead className="hidden lg:table-cell">Show until</TableHead>
                  <TableHead className="text-end">Read by</TableHead>
                  {readOnly ? null : (
                    <TableHead className="text-end">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </tr>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id} className={cn(item.status !== "live" && "text-muted")}>
                    <TableCell className="max-w-md whitespace-normal">
                      <p className="font-medium">{item.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-sm text-muted">{item.body}</p>
                    </TableCell>
                    <TableCell>
                      <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="tabular">{formatDateTime(item.publishedAt)}</p>
                      {item.authorName ? <p className="text-xs text-muted">by {item.authorName}</p> : null}
                    </TableCell>
                    <TableCell className="tabular hidden lg:table-cell">
                      {item.status === "withdrawn" ? `Withdrawn ${formatDate(item.withdrawnAt)}` : item.expiresOn ? formatDate(item.expiresOn) : "Until withdrawn"}
                    </TableCell>
                    <TableCell className="tabular text-end">
                      {item.readCount.toLocaleString("en-US")}
                      <span className="sr-only"> {item.readCount === 1 ? "donor" : "donors"}</span>
                    </TableCell>
                    {readOnly ? null : (
                      <TableCell className="text-end">
                        {item.status === "withdrawn" ? null : (
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={() => setEditing(item)} aria-label={`Edit ${item.title}`}>
                              <Pencil aria-hidden="true" />
                              Edit
                            </Button>
                            <Button variant="secondary" size="sm" onClick={() => setWithdrawing(item)} aria-label={`Withdraw ${item.title}`}>
                              <Undo2 aria-hidden="true" />
                              Withdraw
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          Announcements are withdrawn, never deleted: what donors were told stays on record, and every change is in the audit log.
        </p>
      </Card>

      {writing ? <AnnouncementDialog audience={audience} onClose={() => setWriting(false)} /> : null}
      {editing ? <AnnouncementDialog key={editing.id} announcement={editing} audience={audience} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={withdrawing !== null}
        onOpenChange={(open) => !open && setWithdrawing(null)}
        title="Withdraw this announcement?"
        description={
          <>
            Donors stop seeing <span className="font-medium text-fg">{withdrawing?.title}</span> at once. It stays on this list as withdrawn and cannot be
            published again; write a new announcement instead.
          </>
        }
        confirmLabel="Withdraw"
        destructive
        loading={withdraw.isPending}
        onConfirm={() => withdrawing && withdraw.mutate(withdrawing.id)}
      />
    </>
  );
}
