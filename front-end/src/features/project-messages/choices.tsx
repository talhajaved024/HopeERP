"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import {
  PROJECT_MESSAGE_FILES_MAX,
  PROJECT_MESSAGE_TOTAL_BYTES,
  projectMessageBytes,
  type ProjectImage,
  type ProjectVideo,
  type ProjectWhatsappDonor,
} from "@hope/shared";
import { useLookups } from "@/components/shell/lookups-context";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/form";
import { otherDonors, donorLabel } from "./api";
import { Paged } from "./paged";

export function mediaOptions(photos: ProjectImage[], videos: ProjectVideo[]) {
  return [
    ...photos.map((p) => ({
      ...p,
      kind: "image" as const,
      bytes: 0,
      fitsWhatsapp: true,
      thumb: p.urls.thumb,
    })),
    ...videos.map((v) => ({ ...v, kind: "video" as const, thumb: v.posterUrl })),
  ];
}
type Media = ReturnType<typeof mediaOptions>[number];

export function mediaIssue(files: Media[], ids: string[]) {
  if (ids.length > PROJECT_MESSAGE_FILES_MAX)
    return "Choose at most " + PROJECT_MESSAGE_FILES_MAX + " files.";
  if (files.length !== ids.length)
    return "A selected file is no longer available. Clear the selection and choose again.";
  if (files.some((f) => !f.fitsWhatsapp)) return "A selected video is too large for WhatsApp.";
  if (projectMessageBytes(files) > PROJECT_MESSAGE_TOTAL_BYTES)
    return (
      "These files exceed the " +
      PROJECT_MESSAGE_TOTAL_BYTES / 1_000_000 +
      " MB limit. Send the videos separately."
    );
}

export function MediaChoices({
  files,
  ids,
  change,
  error,
}: {
  files: Media[];
  ids: string[];
  change: (ids: string[]) => void;
  error?: string;
}) {
  const { statuses } = useLookups();
  const full = ids.length >= PROJECT_MESSAGE_FILES_MAX;
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-semibold">
        Photos and videos · {ids.length} of {PROJECT_MESSAGE_FILES_MAX}
      </legend>
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted">
        <span>
          {full
            ? "File limit reached. Remove a file to choose another."
            : "Files go out in the order you choose them."}
        </span>
        {ids.length > 0 && (
          <Button size="sm" variant="link" onClick={() => change([])}>
            Clear selection
          </Button>
        )}
      </div>
      {error && <FieldError>{error}</FieldError>}
      {!files.length && <p>No approved photos or videos yet.</p>}
      {statuses("image_stage").map((stage) => {
        const group = files.filter((f) => f.stage === stage.code);
        if (!group.length) return null;
        return (
          <section key={stage.code} className="space-y-1.5">
            <h3 className="text-xs font-semibold text-muted">
              {stage.label} · {group.length}
            </h3>
            <Paged items={group}>
              {(page) => (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {page.map((file) => {
                    const position = ids.indexOf(file.id);
                    const chosen = position >= 0;
                    const disabled = !file.fitsWhatsapp || (!chosen && full);
                    const name =
                      stage.label +
                      (file.kind === "image" ? " photo" : " video") +
                      (file.caption ? " · " + file.caption : " " + (group.indexOf(file) + 1));
                    return (
                      <label
                        key={file.id}
                        className={
                          "relative cursor-pointer rounded-input border p-1.5 " +
                          (chosen ? "border-primary bg-muted" : "border-border")
                        }
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed gallery thumbnail or video poster */}
                        <img
                          src={file.thumb}
                          alt=""
                          loading="lazy"
                          className="aspect-[4/3] w-full rounded-input object-cover"
                        />
                        <span className="mt-1 flex items-start gap-1.5">
                          <Checkbox
                            aria-label={chosen ? name + ", chosen number " + (position + 1) : name}
                            checked={chosen}
                            disabled={disabled}
                            onCheckedChange={(checked) =>
                              change(checked ? [...ids, file.id] : ids.filter((id) => id !== file.id))
                            }
                          />
                          <span className="min-w-0 pt-1 text-xs">
                            {file.kind === "video" && <Play aria-hidden className="me-1 inline size-3" />}
                            {file.caption || (file.kind === "video" ? "Video" : "Photo")}
                          </span>
                        </span>
                        {chosen && (
                          <span className="absolute start-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-primary-solid text-xs font-semibold text-primary-solid-fg">
                            {position + 1}
                          </span>
                        )}
                        {!file.fitsWhatsapp && (
                          <span className="block text-xs text-muted">
                            Too large for WhatsApp (over 16 MB).
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </Paged>
          </section>
        );
      })}
    </fieldset>
  );
}

// null means the completion report. Empty media selections have no recipients yet.
function received(donor: ProjectWhatsappDonor, ids: string[] | null) {
  return ids === null
    ? Number(donor.receivedReport)
    : ids.filter((id) => donor.receivedMediaIds.includes(id)).length;
}

export function defaults(donors: ProjectWhatsappDonor[], ids: string[] | null) {
  return donors.filter((d) => !d.blocker && received(d, ids) < (ids?.length ?? 1)).map((d) => d.donorId);
}

export function DonorChoices({
  donors,
  others,
  media,
  ids,
  change,
  error,
}: {
  donors: ProjectWhatsappDonor[];
  others: number;
  media: string[] | null;
  ids: string[];
  change: (ids: string[], checked: boolean) => void;
  error?: string;
}) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const matches = donors.filter((d) =>
    [d.donorCode, d.fullName, d.phone].join(" ").toLowerCase().includes(needle),
  );
  const eligible = matches.filter((d) => !d.blocker).map((d) => d.donorId);
  const selected = new Set(ids);
  const all = eligible.length > 0 && eligible.every((id) => selected.has(id));
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold">Donors · {donorLabel(ids.length)} selected</legend>
      {others > 0 && <p className="text-muted">{otherDonors(others)}</p>}
      {!donors.length ? (
        <p>No donors available to message on this project.</p>
      ) : (
        <>
          {!donors.some((d) => !d.blocker) && <p>No donor has a usable WhatsApp number.</p>}
          <div className="relative">
            <SearchInput
              aria-label="Search donors"
              placeholder="Search donors"
              value={search}
              onChange={setSearch}
            />
          </div>
          <label className="flex min-h-9 items-center gap-2">
            <Checkbox
              checked={all}
              disabled={!eligible.length}
              onCheckedChange={(next) => change(eligible, !!next)}
            />
            {needle ? "Select all matching donors" : "Select all"}
          </label>
          {!matches.length && <p>No donors match this search.</p>}
          <Paged key={needle} items={matches}>
            {(page) => (
              <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-input border border-border">
                {page.map((d) => {
                  const count = received(d, media);
                  return (
                    <label
                      key={d.donorId}
                      className={
                        "flex items-start gap-2 p-2.5 " +
                        (d.blocker ? "bg-muted text-muted" : "cursor-pointer hover:bg-muted")
                      }
                    >
                      <Checkbox
                        checked={!d.blocker && selected.has(d.donorId)}
                        disabled={!!d.blocker}
                        onCheckedChange={(next) => change([d.donorId], !!next)}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium">{d.fullName}</span>{" "}
                        <span className="block text-xs text-muted">
                          {d.donorCode}
                          {d.phone && " · " + d.phone}
                        </span>{" "}
                        {d.blocker && (
                          <span className="block text-xs">
                            {d.blocker === "no-phone"
                              ? "No usable phone number."
                              : "Another donor has the same number and is listed instead."}
                          </span>
                        )}
                        {count > 0 && (
                          <span className="block text-xs text-primary-text">
                            {media === null ? "Already has the report" : "Already has " + count + " of these"}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </Paged>
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
    </fieldset>
  );
}
