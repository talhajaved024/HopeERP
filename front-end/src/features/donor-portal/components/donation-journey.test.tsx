import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { DONOR_JOURNEY_STEPS, type DonorJourney } from "@hope/shared";
import { DonationCard } from "./donor-parts";
import { DonationJourney } from "./donation-journey";

const at = "2026-12-01";
const project = { projectId: "one", projectTitle: "Village well" };
const money = { currency: "PKR", amount: "40000.00" };
const currentStep = { key: "paid" as const, label: "Payment received", reachedAt: at };
const steps = DONOR_JOURNEY_STEPS.map((key, i) => ({ key, label: key, reachedAt: i < 2 ? at : null }));

it("uses the supplied current step and leaves later steps undated without reports", () => {
  const { container } = render(
    <DonationJourney donation={{ currentStep, journey: { steps, events: [] }, completionReports: [] }} />,
  );
  expect(container.querySelectorAll("li")).toHaveLength(5);
  expect(container.querySelectorAll("time")).toHaveLength(2);
  expect(container.querySelector('[aria-current="step"]')).toHaveTextContent("paid");
  expect(screen.queryByRole("link")).toBeNull();
});
it("renders each event in API order, including project labels, media and donor-only reports", () => {
  const events: DonorJourney["events"] = [
    { type: "donation_recorded", at, ...money },
    { type: "payment_received", at, ...money, paidVia: "Bank transfer" },
    { type: "receipt_issued", at, receiptNo: "HC-1" },
    { type: "allocated", at, ...money, ...project },
    { type: "project_status", at, ...project, status: "cancelled", statusLabel: { label: "Stopped", tone: "danger" } },
    { type: "media_added", at, ...project, photos: 3, videos: 1, stage: "after", stageLabel: "After" },
    { type: "completion_report", at, projectId: "two", projectTitle: "School", reportNo: "CR-2" },
  ];
  render(
    <DonationJourney
      donation={{
        currentStep,
        journey: { steps, events },
        completionReports: [{ projectId: "two", projectTitle: "School", reportNo: "CR-2", generatedAt: at }],
      }}
    />,
  );
  const history = screen.getAllByRole("list")[1]!;
  expect(history.querySelectorAll("time")).toHaveLength(7);
  expect(history).toHaveTextContent(
    /Donation of PKR 40,000.00 received.*Payment of PKR 40,000.00 received \(Bank transfer\).*Receipt HC-1 issued.*assigned to Village well.*Village well: Stopped.*3 photos and 1 video added — Village well \(After\).*Completion report CR-2 ready/,
  );
  expect(screen.getByRole("link", { name: /Download School/ })).toHaveAttribute(
    "href",
    "/bff/donor-portal/projects/two/completion-report",
  );
});

it("shows the current journey label alongside the payment status on a card", () => {
  render(
    <DonationCard
      donation={{
        ...money,
        id: "d",
        donationDate: at,
        amountPaid: "40000.00",
        amountRemaining: "0.00",
        status: "paid",
        statusLabel: { label: "Paid", tone: "success" },
        purpose: null,
        campaignName: null,
        projects: [],
        mediaCount: 0,
        coverUrl: null,
        currentStep,
      }}
    />,
  );
  expect(screen.getByText("Payment received")).toBeVisible();
  expect(screen.getByText("Paid")).toBeVisible();
});
