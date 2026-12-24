import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseOption } from "@/test/controls";
import { Select } from "./select";
import { SearchableSelect } from "./combobox";
import { PageNonce } from "./nonce";

describe.each([Select, SearchableSelect])("choice controls", (Control) => {
  it("keeps late values, empty choices and field wiring", async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    function Example({ ready }: { ready: boolean }) {
      const [value, setValue] = useState("old");
      return (
        <form>
          <label htmlFor="choice">Scope</label>
          <Control
            id="choice"
            name="scope"
            value={value}
            aria-invalid
            onChange={(next) => {
              changed(next);
              setValue(next);
            }}
          >
            <option value="">All</option>
            {ready && <option value="old">Saved</option>}
          </Control>
        </form>
      );
    }
    const { rerender } = render(<Example ready={false} />);
    const trigger = screen.getByRole("combobox", { name: "Scope" });
    expect(trigger).toHaveAttribute("aria-invalid", "true");
    rerender(<Example ready />);
    expect(trigger).toHaveTextContent("Saved");
    expect(changed).not.toHaveBeenCalled();
    await chooseOption(user, trigger, "");
    expect(trigger).toHaveTextContent("All");
    expect(changed).toHaveBeenCalledExactlyOnceWith("");
  });
});

it("passes the document nonce to the Radix viewport and supports keyboard selection", async () => {
  const user = userEvent.setup();
  render(
    <PageNonce value="document-nonce">
      <Select defaultValue="1">
        <option value="1">First</option>
        <option value="2">Last</option>
      </Select>
    </PageNonce>,
  );
  const trigger = screen.getByRole("combobox");
  trigger.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("listbox");
  expect(document.querySelector('style[nonce="document-nonce"]')).toBeTruthy();
  await user.keyboard("{End}{Enter}");
  expect(trigger).toHaveTextContent("Last");
});

it("searches the loaded labels and clears the query when closed", async () => {
  const user = userEvent.setup();
  render(
    <SearchableSelect value="">
      <option value="">All</option>
      <option value="1">Water</option>
    </SearchableSelect>,
  );
  const trigger = screen.getByRole("combobox");
  await user.click(trigger);
  await user.keyboard("wat");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.keyboard("{Escape}");
  await user.click(trigger);
  expect(screen.getAllByRole("option")).toHaveLength(2);
});
