"use client";

import { useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  PROJECT_MESSAGE_TEXT_MAX,
  WHATSAPP_CAPTION_MAX,
  projectMessageCreateSchema,
  type ProjectMessageCreate,
  type ProjectMessage,
  type ProjectVideo,
  type ProjectWhatsapp,
} from "@hope/shared";
import { useLookups } from "@/components/shell/lookups-context";
import { QueryError } from "@/components/query-error";
import { defaultWhatsappNumber, WhatsappNumberField } from "@/components/whatsapp-number-field";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, FormAlert } from "@/components/ui/form";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { fetchProjectImages, projectKeys, projectPaths } from "@/features/projects/api";
import { bffGet } from "@/lib/bff-client";
import { applyProblemToForm } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { donorLabel, failedDonors, fileLabel, sendMessage, whatsappOptions, type Draft } from "./api";
import { defaults, DonorChoices, MediaChoices, mediaIssue, mediaOptions } from "./choices";

interface Props {
  draft?: Draft;
  projectId: string;
  onSent: (message: ProjectMessage) => void;
  onClose: () => void;
}

export function SendSheet({ draft, ...props }: Props) {
  return draft ? <Window key={draft.key} {...props} draft={draft} /> : null;
}

function Window({ draft, projectId, onSent, onClose }: Required<Props>) {
  const media = draft.kind === "media";
  const options = useQuery(whatsappOptions(projectId));
  const photos = useQuery({
    queryKey: projectKeys.images(projectId),
    queryFn: ({ signal }) => fetchProjectImages(projectId, signal),
    enabled: media,
  });
  const videos = useQuery({
    queryKey: projectKeys.videos(projectId),
    queryFn: ({ signal }) => bffGet<{ data: ProjectVideo[] }>(projectPaths.videos(projectId), signal),
    enabled: media,
  });
  const queries = media ? [options, photos, videos] : [options];
  const failed = queries.find((q) => q.isError);
  const refresh = () => Promise.all(queries.map((q) => q.refetch()));
  const send = useMutation({
    mutationFn: (body: ProjectMessageCreate) => sendMessage(projectId, body, draft.key),
    retry: false,
    networkMode: "always",
    onSuccess: onSent,
  });
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !send.isPending) onClose();
      }}
    >
      <SheetContent hideClose={send.isPending} className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{media ? "Send photos and videos" : "Send completion report"}</SheetTitle>
          <SheetDescription>
            {draft.previous
              ? "This is a new send. Check the files and donors before sending."
              : "Send a WhatsApp message to the project’s donors."}
          </SheetDescription>
        </SheetHeader>
        {options.data && options.isFetchedAfterMount && (!media || (photos.data && videos.data)) ? (
          <Compose
            draft={draft}
            data={options.data}
            files={mediaOptions(photos.data?.data ?? [], videos.data?.data ?? [])}
            refresh={refresh}
            checking={queries.some((q) => q.isFetching)}
            loadError={failed?.error}
            submit={send.mutateAsync}
            sending={send.isPending}
            close={onClose}
          />
        ) : (
          <SheetBody>
            {failed ? (
              <QueryError error={failed.error} onRetry={refresh} />
            ) : (
              <p role="status">Loading WhatsApp details…</p>
            )}
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  );
}

function initialValues({ kind, previous }: Draft, data: ProjectWhatsapp): ProjectMessageCreate {
  const from =
    data.numbers?.find((n) => n.ready && n.id === previous?.from) ?? defaultWhatsappNumber(data.numbers);
  const mediaIds = previous?.files.flatMap((f) => (f.mediaId ? [f.mediaId] : [])) ?? [];
  const failed = previous ? new Set(failedDonors(previous)) : null;
  // A later send may have succeeded since the failure that opened this sheet.
  const donorIds = defaults(data.donors, kind === "report" ? null : mediaIds).filter(
    (id) => !failed || failed.has(id),
  );
  const common = { from: from?.id ?? "", donorIds, text: previous?.text ?? data.suggested[kind] };
  return kind === "report" ? { kind, ...common } : { kind, ...common, mediaIds };
}

interface ComposeProps {
  draft: Draft;
  data: ProjectWhatsapp;
  files: ReturnType<typeof mediaOptions>;
  refresh: () => void;
  checking: boolean;
  loadError: unknown;
  submit: (body: ProjectMessageCreate) => Promise<ProjectMessage>;
  sending: boolean;
  close: () => void;
}

function Compose({ draft, data, files, refresh, checking, loadError, submit, sending, close }: ComposeProps) {
  const { statusLabel } = useLookups();
  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<ProjectMessageCreate>({
    resolver: schemaResolver(projectMessageCreateSchema),
    defaultValues: initialValues(draft, data),
  });
  const media = draft.kind === "media";
  const mediaIds = useWatch({ control, name: "mediaIds" }) ?? [];
  const donorIds = useWatch({ control, name: "donorIds" });
  const from = useWatch({ control, name: "from" });
  const text = useWatch({ control, name: "text" });
  const [confirmation, setConfirmation] = useState<ProjectMessageCreate>();
  const [uncertain, setUncertain] = useState<ProjectMessageCreate>();
  const inFlight = useRef(false);
  const manual = useRef(new Map<string, boolean>());

  const byId = new Map(files.map((f) => [f.id, f]));
  const selected = mediaIds.flatMap((id) => byId.get(id) ?? []);
  const issue = media ? mediaIssue(selected, mediaIds) : undefined;
  const chosen = new Set(donorIds);
  const recipients = data.donors.filter((d) => !d.blocker && chosen.has(d.donorId));
  const stale = recipients.length !== donorIds.length;
  const sender = data.numbers?.find((n) => n.id === from && n.ready);
  const ready = media ? mediaIds.length > 0 && !issue : data.report?.ready;
  const disabled =
    !ready || !sender || !data.configured || !recipients.length || stale || !!loadError || checking;
  const first = selected[0];
  const caption =
    first && [statusLabel(first.stage, "image_stage"), first.caption].filter(Boolean).join(": ");
  const preview = [text.trim().replaceAll("{name}", () => recipients[0]?.fullName ?? ""), caption]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, WHATSAPP_CAPTION_MAX);
  const what = media ? fileLabel(selected) : "completion report " + (data.report?.reportNo ?? "");
  const limit =
    sender && recipients.length > sender.peopleRemaining
      ? "This number can reach " +
        sender.peopleRemaining +
        (sender.peopleRemaining === 1 ? " more person" : " more people") +
        " today. The rest go out by themselves as soon as it can."
      : null;

  function chooseDonors(ids: string[], checked: boolean) {
    const changed = new Set(ids);
    for (const id of changed) manual.current.set(id, checked);
    const eligible = data.donors.filter(
      (d) => !d.blocker && (changed.has(d.donorId) ? checked : chosen.has(d.donorId)),
    );
    setValue(
      "donorIds",
      eligible.map((d) => d.donorId),
    );
    clearErrors("donorIds");
  }

  function chooseFiles(ids: string[]) {
    setValue("mediaIds", ids);
    clearErrors("mediaIds");
    // Recalculate defaults for this set of files, but keep explicit choices and failed-only resends.
    if (draft.previous) return;
    const suggested = new Set(defaults(data.donors, ids));
    setValue(
      "donorIds",
      data.donors
        .filter((d) => !d.blocker && (manual.current.get(d.donorId) ?? suggested.has(d.donorId)))
        .map((d) => d.donorId),
    );
  }

  async function confirm(body: ProjectMessageCreate) {
    if (inFlight.current) return;
    inFlight.current = true;
    clearErrors();
    try {
      await submit(body);
    } catch (error) {
      setConfirmation(undefined);
      if (isApiError(error) && error.status === 422) {
        setUncertain(undefined);
        const mapped = applyProblemToForm<ProjectMessageCreate>(error, setError, [
          "mediaIds",
          "donorIds",
          "from",
          "text",
        ]);
        setError("root", { message: mapped ? "Check the highlighted choices above." : error.message });
        refresh();
      } else if (isApiError(error) && error.status === 409) {
        setUncertain(undefined);
        setError("root", { message: error.message });
        refresh();
      } else if (
        isApiError(error) &&
        (error.slug === "whatsapp-not-connected" || error.slug === "whatsapp-not-configured")
      ) {
        setUncertain(undefined);
        setError("root", {
          message:
            error.slug === "whatsapp-not-configured"
              ? "WhatsApp isn't set up yet."
              : "Couldn’t read the WhatsApp numbers. Try again.",
        });
        refresh();
      } else if (isApiError(error) && error.status >= 400 && error.status < 500) {
        setError("root", { message: error.message });
      } else {
        // The server may already have accepted it. Only replay the same request and key.
        setUncertain(body);
      }
      inFlight.current = false;
    }
  }

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col text-sm [overflow-wrap:anywhere]"
      onSubmit={handleSubmit((body) => {
        if (!disabled && !uncertain && !sending) setConfirmation(body);
      })}
    >
      <SheetBody className="space-y-5">
        {loadError != null && <QueryError error={loadError} onRetry={refresh} />}
        <fieldset disabled={sending || !!uncertain} className="min-w-0 space-y-5">
          {media ? (
            <MediaChoices
              files={files}
              ids={mediaIds}
              change={chooseFiles}
              error={("mediaIds" in errors && errors.mediaIds?.message) || issue}
            />
          ) : (
            <div className="space-y-1 rounded-input bg-muted p-3">
              <p className="font-semibold">Completion report {data.report?.reportNo}</p>
              <p>Donors get their own copy, without other donors&apos; names.</p>
              {!ready && <p>The completion report PDF isn’t ready yet.</p>}
            </div>
          )}
          <DonorChoices
            donors={data.donors}
            others={data.otherDonors}
            ids={donorIds}
            change={chooseDonors}
            media={media ? mediaIds : null}
            error={errors.donorIds?.message}
          />
          {stale && (
            <FormAlert tone="warning">
              Some selected donors are no longer available.{" "}
              <Button variant="link" onClick={() => chooseDonors([], false)}>
                Remove unavailable donors
              </Button>
            </FormAlert>
          )}
          <WhatsappNumberField
            numbers={data.numbers}
            value={from}
            onChange={(next) => {
              setValue("from", next);
              clearErrors("from");
            }}
            onRetry={refresh}
            checking={checking}
            error={errors.from?.message}
          />
          {!data.configured && <p>WhatsApp isn&apos;t set up yet. Ask an administrator.</p>}
          {limit && <FormAlert tone="warning">{limit}</FormAlert>}
          <Field label="Message" hint={"{name} becomes the donor’s name."} error={errors.text?.message}>
            {(field) => (
              <Textarea {...field} {...register("text")} maxLength={PROJECT_MESSAGE_TEXT_MAX} rows={4} />
            )}
          </Field>
          {recipients[0] && (
            <section aria-label="Message preview" className="rounded-input border border-border bg-muted p-3">
              <h3 className="mb-2 text-xs font-semibold text-muted">Preview for {recipients[0].fullName}</h3>
              <p className="whitespace-pre-wrap">{preview}</p>
            </section>
          )}
        </fieldset>
      </SheetBody>
      {errors.root?.message && <FormAlert className="mx-5 mb-2">{errors.root.message}</FormAlert>}
      {uncertain && (
        <FormAlert tone="warning" className="mx-5 mb-2">
          We couldn’t confirm the send. Try this exact request again here to avoid sending twice.
        </FormAlert>
      )}
      <SheetFooter className="flex-wrap">
        <span className="me-auto text-xs text-muted">{donorLabel(recipients.length)}</span>
        <Button variant="secondary" disabled={sending} onClick={close}>
          Cancel
        </Button>
        {uncertain ? (
          <Button loading={sending} onClick={() => void confirm(uncertain)}>
            Try same request
          </Button>
        ) : (
          <Button type="submit" disabled={disabled || sending}>
            Review send
          </Button>
        )}
      </SheetFooter>
      <ConfirmDialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open) setConfirmation(undefined);
        }}
        title={
          "Send " + what + " to " + donorLabel(recipients.length) + " from " + (sender?.name ?? from) + "?"
        }
        description={limit ?? "Messages go out in the background. You can follow them on the project."}
        confirmLabel="Send"
        loading={sending}
        onConfirm={() => {
          if (!confirmation) return;
          if (disabled) {
            setConfirmation(undefined);
            setError("root", { message: "Check the latest choices before sending." });
            return;
          }
          void confirm(confirmation);
        }}
      />
    </form>
  );
}
