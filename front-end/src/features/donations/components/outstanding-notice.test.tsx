import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Donation } from "@hope/shared";
import { renderWithQuery } from "@/test/render";
import { OutstandingNotice, outstandingSummary, outstandingTotals } from "@/features/donations/components/outstanding-notice";

function donation(overrides: Partial<Donation>): Donation {
  return {
    id: crypto.randomUUID(),
    donorId: "d1",
    donorName: "Bilal Ahmed",
    donorCode: "DN-000001",
    campaignId: null,
    campaignName: null,
    donationDate: "2026-10-05",
    amount: "100000.00",
    currency: "PKR",
    amountPaid: "40000.00",
    amountRemaining: "60000.00",
    amountAllocated: "0.00",
    amountUnallocated: "100000.00",
    status: "partially_paid",
    purpose: "Clean water",
    createdAt: "2026-10-05T08:00:00.000Z",
    updatedAt: "2026-10-05T08:00:00.000Z",
    ...overrides,
  } as Donation;
}

describe("what a donor still owes", () => {
  it("adds up per currency and never across currencies", () => {
    const list = [
      donation({ amountRemaining: "60000.00" }),
      donation({ amountRemaining: "15000.50", status: "pending" }),
      donation({ amountRemaining: "200.00", currency: "USD", amount: "500.00" }),
    ];
    expect(outstandingTotals(list)).toEqual([
      { currency: "PKR", amount: "75000.50" },
      { currency: "USD", amount: "200.00" },
    ]);
    expect(outstandingSummary(list)).toBe("PKR 75,000.50 + USD 200.00");
  });
});

describe("OutstandingNotice", () => {
  it("shows nothing for a donor who owes nothing", () => {
    const { container } = renderWithQuery(<OutstandingNotice donorName="Bilal Ahmed" donations={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says what is owed and opens the payment form for the chosen donation", async () => {
    const partial = donation({});
    const onRecordPayment = vi.fn();
    renderWithQuery(<OutstandingNotice donorName="Bilal Ahmed" donations={[partial]} onRecordPayment={onRecordPayment} />);

    expect(screen.getByRole("status")).toHaveTextContent("Bilal Ahmed still owes PKR 60,000.00 on an earlier donation");
    expect(screen.getByText(/Continue here only for a new gift/)).toBeInTheDocument();
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("PKR 60,000.00 left of PKR 100,000.00");
    expect(row).toHaveTextContent("05 Oct 2026");
    expect(row).toHaveTextContent("Clean water");

    await userEvent.setup({ delay: null }).click(screen.getByRole("button", { name: /Record a payment for the donation of 05 Oct 2026/ }));
    expect(onRecordPayment).toHaveBeenCalledWith(partial);
  });

  it("only warns people who may not record payments, and sends them to Payments", () => {
    renderWithQuery(<OutstandingNotice donorName="Bilal Ahmed" donations={[donation({})]} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/record it as a payment under Payments/)).toBeInTheDocument();
  });

  it("lists the first three and counts the rest", () => {
    const five = Array.from({ length: 5 }, (_, i) => donation({ amountRemaining: "1000.00", donationDate: `2026-10-0${i + 1}` }));
    renderWithQuery(<OutstandingNotice donorName="Bilal Ahmed" donations={five} onRecordPayment={() => undefined} />);
    expect(screen.getByRole("status")).toHaveTextContent("still owes PKR 5,000.00 on 5 earlier donations");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/and 2 more/)).toBeInTheDocument();
  });
});
