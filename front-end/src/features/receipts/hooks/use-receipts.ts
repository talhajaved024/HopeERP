"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Receipt, ReceiptWhatsappSend } from "@hope/shared";
import { usePortalNavigate } from "@/components/shell/portal-link";
import { toast } from "@/components/ui/toaster";
import { donorKeys } from "@/features/donors/api";
import {
  emailReceipt,
  fetchReceipt,
  fetchReceipts,
  fetchWhatsappPreview,
  sendReceiptWhatsapp,
  issueReceipt,
  receiptKeys,
  voidReceipt,
  waitForJob,
  type ReceiptFilters,
} from "@/features/receipts/api";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";

/** One page of the receipts grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function useReceiptPage(filters: ReceiptFilters, cursor: string | null) {
  return useQuery({
    queryKey: receiptKeys.page(filters, cursor),
    queryFn: ({ signal }) => fetchReceipts(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

function useRefreshReceipts() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: receiptKeys.all });
    // Receipts appear on the donor timeline.
    void queryClient.invalidateQueries({ queryKey: donorKeys.all });
  };
}

/**
 * Issue → 202 with a job id → a toast follows the PDF job to completion (docs/01-frontend.md
 * §4, "job progress toast"). The list refreshes when the row is created and again when the
 * PDF is ready, so the Download action unlocks by itself.
 */
export function useIssueReceipt() {
  const navigate = usePortalNavigate();
  const refresh = useRefreshReceipts();
  return useMutation({
    mutationFn: (body: { donationId: string; email: boolean }) => issueReceipt(body),
    onSuccess: (issued, body) => {
      refresh();
      toast.promise(waitForJob(issued.jobId).finally(refresh), {
        loading: `Generating ${issued.receiptNo}…`,
        success: () => ({
          message: body.email
            ? `${issued.receiptNo} is ready and is being emailed to the donor`
            : `${issued.receiptNo} is ready to download`,
          action: {
            label: "Send on WhatsApp",
            onClick: () => navigate(`/receipts?whatsapp=${encodeURIComponent(issued.receiptId)}`),
          },
        }),
        error: (error: unknown) =>
          `${issued.receiptNo}: ${error instanceof Error ? error.message : "the PDF could not be generated"}`,
      });
    },
  });
}

export function useEmailReceipt() {
  const refresh = useRefreshReceipts();
  return useMutation({
    mutationFn: ({ id }: { id: string; receiptNo: string }) => emailReceipt(id),
    onSuccess: (queued, { receiptNo }) => {
      toast.promise(waitForJob(queued.jobId).finally(refresh), {
        loading: `Emailing ${receiptNo}…`,
        success: `${receiptNo} was emailed to the donor`,
        error: (error: unknown) =>
          `${receiptNo}: ${error instanceof Error ? error.message : "the email could not be sent"}`,
      });
    },
  });
}

export function useVoidReceipt() {
  const refresh = useRefreshReceipts();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => voidReceipt(id, reason),
    onSettled: refresh,
  });
}

export function useWhatsappPreview(id: string, row?: Receipt) {
  return useQuery({
    queryKey: receiptKeys.whatsapp(id),
    queryFn: async ({ signal }) => {
      // The ready toast can target a receipt outside the current page of results.
      const [preview, receipt] = await Promise.all([fetchWhatsappPreview(id, signal), row ?? fetchReceipt(id)]);
      return { preview, receipt };
    },
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => query.state.data?.preview.blocker === "pdf-pending" ? 3000 : false,
  });
}

export function useSendReceiptWhatsapp(receipt: Receipt) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ReceiptWhatsappSend) => sendReceiptWhatsapp(receipt.id, body),
    retry: false,
    gcTime: 0,
    // These run even if the user closes the window while WhatsApp is answering.
    onSuccess: ({ to }) => {
      toast.success(`${receipt.receiptNo} sent on WhatsApp to ${to}`);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: receiptKeys.lists() });
    },
  });
}
