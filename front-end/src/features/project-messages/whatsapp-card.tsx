"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Images } from "lucide-react";
import type { ProjectMessage, ProjectMessageDetail } from "@hope/shared";
import { WhatsappIcon } from "@/components/icons/whatsapp-icon";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { ProjectMessageSheet } from "@/features/lazy-forms";
import { historyOptions, otherDonors, whatsappOptions, type Draft } from "./api";
import { MessageHistory } from "./message-history";

export function WhatsappCard({ projectId }: { projectId: string }) {
  // useCan also excludes writes in a read-only view.
  return useCan("projects:message") ? <Messaging projectId={projectId} /> : null;
}

function Messaging({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const options = useQuery(whatsappOptions(projectId));
  const [draft, setDraft] = useState<Draft>();
  const [expanded, setExpanded] = useState<string>();
  const data = options.data;

  function open(kind: ProjectMessage["kind"], previous?: ProjectMessageDetail) {
    setDraft({ kind, previous, key: crypto.randomUUID() });
  }
  function sent(message: ProjectMessage) {
    setDraft(undefined);
    setExpanded(message.id);
    const { queryKey } = historyOptions(projectId);
    client.setQueryData(queryKey, (old) => ({
      data: [message, ...(old?.data ?? []).filter((row) => row.id !== message.id)],
    }));
    void client.invalidateQueries({ queryKey });
    void client.invalidateQueries({ queryKey: whatsappOptions(projectId).queryKey });
  }

  return (
    <Card aria-label="WhatsApp to donors">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <WhatsappIcon className="size-5 text-primary-text" /> WhatsApp to donors
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm [overflow-wrap:anywhere]">
        {options.isPending && <p role="status">Checking WhatsApp…</p>}
        {options.isError && <QueryError error={options.error} onRetry={options.refetch} />}
        {data && (
          <>
            {!data.configured ? (
              <p>WhatsApp isn&apos;t set up yet. Ask an administrator.</p>
            ) : !data.donors.length ? (
              <p>No donors available to message on this project.</p>
            ) : !data.donors.some((d) => !d.blocker) ? (
              <p>No donor has a usable WhatsApp number.</p>
            ) : null}
            {data.otherDonors > 0 && <p className="text-muted">{otherDonors(data.otherDonors)}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => open("media")} disabled={!data.configured}>
                <Images aria-hidden /> Send photos and videos
              </Button>
              {data.report && (
                <Button
                  variant="secondary"
                  onClick={() => open("report")}
                  disabled={!data.configured || !data.report.ready}
                >
                  <FileText aria-hidden /> Send completion report
                </Button>
              )}
            </div>
            {data.report && !data.report.ready && (
              <p className="text-muted">The completion report PDF is still being prepared.</p>
            )}
          </>
        )}
        <MessageHistory
          projectId={projectId}
          options={data}
          expanded={expanded}
          expand={setExpanded}
          resend={(previous) => open(previous.kind, previous)}
        />
      </CardContent>
      <ProjectMessageSheet
        projectId={projectId}
        draft={draft}
        onClose={() => setDraft(undefined)}
        onSent={sent}
      />
    </Card>
  );
}
