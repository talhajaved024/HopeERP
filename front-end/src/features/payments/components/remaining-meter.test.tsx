import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { RemainingMeter } from "@/features/payments/components/remaining-meter";

function Harness() {
  const [entered, setEntered] = useState("");
  return (
    <>
      <label>
        Amount
        <input value={entered} onChange={(event) => setEntered(event.target.value)} />
      </label>
      <RemainingMeter amount="150000.00" amountPaid="50000.00" currency="PKR" entered={entered} />
    </>
  );
}

describe("RemainingMeter", () => {
  it("shows the outstanding balance before anything is typed", () => {
    render(<RemainingMeter amount="150000.00" amountPaid="50000.00" currency="PKR" entered="" />);

    expect(screen.getByTestId("remaining-amount")).toHaveTextContent("PKR 100,000.00");
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "33");
    expect(meter).toHaveAttribute("aria-valuetext", "PKR 100,000.00 remaining of PKR 150,000.00");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("updates live as the amount is typed", async () => {
    const user = userEvent.setup({ delay: null });
    render(<Harness />);
    const input = screen.getByLabelText("Amount");

    await user.type(input, "25000");
    expect(screen.getByTestId("remaining-amount")).toHaveTextContent("PKR 75,000.00");
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "50");

    await user.clear(input);
    await user.type(input, "100000");
    expect(screen.getByTestId("remaining-amount")).toHaveTextContent("PKR 0.00");
    expect(screen.getByText("This payment settles the donation in full.")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
  });

  it("warns, with text and not just colour, when the entry exceeds the balance", async () => {
    const user = userEvent.setup({ delay: null });
    render(<Harness />);

    await user.type(screen.getByLabelText("Amount"), "100000.01");

    expect(screen.getByTestId("remaining-amount")).toHaveTextContent("-PKR 0.01");
    expect(screen.getByRole("alert")).toHaveTextContent("This is more than the outstanding balance of PKR 100,000.00.");
  });

  it("ignores text that is not an amount", () => {
    render(<RemainingMeter amount="150000.00" amountPaid="50000.00" currency="PKR" entered="12abc" />);
    expect(screen.getByTestId("remaining-amount")).toHaveTextContent("PKR 100,000.00");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
