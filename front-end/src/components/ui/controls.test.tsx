import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Checkbox } from "./checkbox";
import { Switch } from "./switch";
import { Radio, RadioGroup } from "./radio-group";
import { Progress } from "./progress";
import { Slider } from "./slider";
import { Collapsible } from "./collapsible";
import { NumberInput, SearchInput } from "./input";
import { TextTooltip, TooltipProvider } from "./tooltip";

it.each([
  ["checkbox", Checkbox],
  ["switch", Switch],
] as const)("toggles a labelled %s with Space", async (role, Control) => {
  const user = userEvent.setup();
  render(
    <label>
      <Control />
      Active
    </label>,
  );
  const field = screen.getByRole(role, { name: "Active" });
  await user.tab();
  await user.keyboard(" ");
  expect(field).toBeChecked();
  await user.click(screen.getByText("Active"));
  expect(field).not.toBeChecked();
});

it("chooses one radio by arrow key", async () => {
  const user = userEvent.setup();
  render(
    <RadioGroup defaultValue="a">
      <Radio aria-label="A" value="a" />
      <Radio aria-label="B" value="b" />
    </RadioGroup>,
  );
  await user.tab();
  await user.keyboard("{ArrowDown>}");
  await waitFor(() => expect(screen.getByLabelText("B")).toHaveFocus());
  await user.keyboard("{/ArrowDown}");
  await waitFor(() => expect(screen.getByLabelText("B")).toBeChecked());
  expect(screen.getByLabelText("A")).not.toBeChecked();
});

it("commits a slider only on key release and exposes progress", async () => {
  const user = userEvent.setup();
  const commit = vi.fn();
  function Example() {
    const [value, set] = useState(50);
    return (
      <>
        <Slider aria-label="Share" value={value} onChange={set} step={5} onCommit={commit} />
        <Progress aria-label="Uploading" value={value} />
      </>
    );
  }
  render(<Example />);
  await user.tab();
  await user.keyboard("{ArrowRight>3}");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "65");
  expect(commit).not.toHaveBeenCalled();
  await user.keyboard("{/ArrowRight}");
  expect(commit).toHaveBeenCalledExactlyOnceWith(65);
});

it("expands and collapses with a labelled button", async () => {
  const user = userEvent.setup();
  render(<Collapsible label="Figures">Table</Collapsible>);
  await user.click(screen.getByText("Figures"));
  expect(screen.getByText("Table")).toBeVisible();
  await user.keyboard("{Enter}");
  expect(screen.queryByText("Table")).toBeNull();
});

it("keeps numeric constraints and clears a search with focus", async () => {
  const user = userEvent.setup();
  const changed = vi.fn();
  render(
    <>
      <NumberInput defaultValue={2} min={3} />
      <SearchInput value="blue" onChange={changed} />
    </>,
  );
  expect(screen.getByRole("spinbutton")).toBeInvalid();
  await user.click(screen.getByLabelText("Clear search"));
  expect(changed).toHaveBeenCalledExactlyOnceWith("");
  expect(screen.getByRole("searchbox")).toHaveFocus();
});

it("explains text on focus and tap", async () => {
  const user = userEvent.setup();
  render(
    <TooltipProvider>
      <TextTooltip label="Full text">Short</TextTooltip>
    </TooltipProvider>,
  );
  await user.tab();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Full text");
  await user.keyboard("{Escape}");
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByRole("tooltip")).toBeVisible();
});
