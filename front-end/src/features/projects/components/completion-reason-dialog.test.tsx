import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@hope/shared";
import { CompletionReasonDialog } from "@/features/projects/components/completion-reason-dialog";

const project = {
  id: "p1",
  projectCode: "HP-2026-0007",
  title: "Village well",
  currency: "PKR",
  estimatedCost: "1000.00",
  allocated: "600.00",
} as Project;

describe("CompletionReasonDialog", () => {
  it("is closed until a project is waiting for a reason", () => {
    render(<CompletionReasonDialog project={null} shortfall={null} loading={false} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the shortfall and does not complete without a real reason", async () => {
    const onConfirm = vi.fn();
    render(<CompletionReasonDialog project={project} shortfall="400.00" loading={false} onConfirm={onConfirm} onCancel={vi.fn()} />);
    const user = userEvent.setup({ delay: null });

    expect(screen.getByRole("dialog")).toHaveTextContent("Complete HP-2026-0007 below its estimated cost?");
    expect(screen.getByRole("dialog")).toHaveTextContent("PKR 400.00 short of the estimated cost");
    expect(screen.getByRole("dialog")).toHaveTextContent("PKR 600.00 is allocated to this project, of an estimated PKR 1,000.00");

    await user.click(screen.getByRole("button", { name: "Complete project" }));
    expect(await screen.findByText("Give a reason of at least 10 characters")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Why is it being completed anyway/), "  too few ");
    await user.click(screen.getByRole("button", { name: "Complete project" }));
    expect(onConfirm).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Why is it being completed anyway/));
    await user.type(screen.getByLabelText(/Why is it being completed anyway/), "  The well cost less than estimated.  ");
    await user.click(screen.getByRole("button", { name: "Complete project" }));
    expect(onConfirm).toHaveBeenCalledWith("The well cost less than estimated.");
  });

  it("cancels without completing", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<CompletionReasonDialog project={project} shortfall="400.00" loading={false} onConfirm={onConfirm} onCancel={onCancel} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
