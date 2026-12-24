import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { todayIsoDate } from "@/lib/format";
import { chooseOption, typeDate } from "@/test/controls";
import { DatePicker } from "./date-picker";
import { displayDay, parseDay } from "./date-text";

function Example({ save, required }: { save: (iso: string) => void; required?: boolean }) {
  const [value, setValue] = useState("2026-12-23");
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(value);
      }}
    >
      <DatePicker
        aria-label="Day"
        value={value}
        onChange={setValue}
        required={required}
        min="2000-01-01"
        max="2026-12-26"
      />
      <button>Save</button>
    </form>
  );
}

describe.each([true, false])("editing an existing date (required=%s)", (required) => {
  it.each([
    { edit: "replace the day", start: 0, end: 2, keys: "15", text: "15/12/2026", iso: "2026-12-15" },
    { edit: "delete the day", start: 0, end: 0, keys: "{Delete}{Delete}15", text: "15/12/2026", iso: "2026-12-15" },
    { edit: "backspace in the month", start: 5, end: 5, keys: "{Backspace}1", text: "23/11/2026", iso: "2026-11-23" },
    { edit: "replace the month", start: 3, end: 5, keys: "10", text: "23/10/2026", iso: "2026-10-23" },
  ])("$edit", async ({ start, end, keys, text, iso }) => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<Example save={save} required={required} />);
    const field = screen.getByRole<HTMLInputElement>("textbox");
    expect(field).toHaveValue("23/12/2026");
    await user.click(field);
    field.setSelectionRange(start, end);
    await user.keyboard(keys);
    expect(field).toHaveValue(text);
    expect(field.selectionStart).toBe(start === 0 ? 2 : 5);
    await user.click(screen.getByText("Save"));
    expect(save).toHaveBeenCalledExactlyOnceWith(iso);
  });

  it("keeps an invalid edit and blocks Save after blur", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<Example save={save} required={required} />);
    const field = screen.getByRole<HTMLInputElement>("textbox");
    for (const day of ["32", "27"]) {
      await user.click(field);
      field.setSelectionRange(0, 2);
      await user.keyboard(day);
      await user.click(screen.getByText("Save"));
      expect(field).toHaveValue(day + "/12/2026");
      expect(screen.getByRole("alert")).toBeVisible();
      expect(save).not.toHaveBeenCalled();
    }
  });
});

it("keeps single digits until blur and saves the ISO date", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  render(<Example save={save} />);
  const field = screen.getByRole<HTMLInputElement>("textbox");
  await user.click(field);
  field.setSelectionRange(0, 5);
  await user.keyboard("5/1");
  expect(field).toHaveValue("5/1/2026");
  await user.tab();
  expect(field).toHaveValue("05/01/2026");
  await user.click(screen.getByText("Save"));
  expect(save).toHaveBeenCalledExactlyOnceWith("2026-01-05");
});

it("replaces a draft with the latest value or Today", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const { rerender } = render(<DatePicker value="2026-12-03" onChange={change} />);
  const field = screen.getByRole<HTMLInputElement>("textbox");
  await user.click(field);
  field.setSelectionRange(0, 1);
  await user.keyboard("{Delete}");
  expect(change).toHaveBeenCalledExactlyOnceWith("2026-12-03");
  expect(field).toHaveValue("3/12/2026");
  rerender(<DatePicker value="2025-10-18" onChange={change} />);
  expect(field).toHaveValue("18/10/2025");
  field.setSelectionRange(0, 2);
  await user.keyboard("32");
  await user.click(screen.getByLabelText("Open calendar"));
  await user.click(await screen.findByRole("button", { name: "Today" }));
  const today = todayIsoDate();
  expect(change).toHaveBeenLastCalledWith(today);
  rerender(<DatePicker value={today} onChange={change} />);
  expect(field).toHaveValue(displayDay(today));
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["Asia/Karachi", "Europe/London", "America/Los_Angeles"])("keeps the day in %s", async (zone) => {
  vi.stubEnv("TZ", zone);
  try {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<Example save={save} />);
    const field = screen.getByLabelText("Day");
    expect(field).toHaveValue("23/12/2026");
    await user.clear(field);
    await user.type(field, "23 Dec 2025");
    expect(field).toHaveValue("23 Dec 2025");
    await user.tab();
    expect(field).toHaveValue("23/12/2025");
    await user.click(screen.getByText("Save"));
    expect(save).toHaveBeenCalledWith("2025-12-23");
    await user.click(screen.getByLabelText("Open calendar"));
    await chooseOption(user, await screen.findByLabelText("Year"), "2024");
    await chooseOption(user, screen.getByLabelText("Month"), "02");
    await user.click(screen.getByText("29"));
    await user.click(screen.getByText("Save"));
    expect(save).toHaveBeenLastCalledWith("2024-02-29");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("blocks invalid optional dates, never sends a stale date, disables dates outside bounds and clears", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  render(<Example save={save} />);
  const field = screen.getByLabelText("Day");
  for (const text of ["31/02/2024", "29/02/2025", "12/12/1999", "27/12/2026", "invalid"]) {
    await user.clear(field);
    await user.type(field, text);
    await user.click(screen.getByText("Save"));
    expect(field).toHaveValue(text);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  }
  expect(parseDay("03/04/2026")).toBe("2026-04-03");
  await typeDate(user, field, "2026-12-23");
  await user.click(screen.getByLabelText("Open calendar"));
  expect(await screen.findByText("27")).toBeDisabled();
  await user.click(screen.getByText("Clear"));
  expect(field).toHaveValue("");
});

it("changes a filter only on a complete date and follows external updates", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const { rerender } = render(<DatePicker onChange={change} />);
  await user.type(screen.getByRole("textbox"), "23/12/202");
  expect(change).not.toHaveBeenCalled();
  await user.keyboard("6");
  expect(change).toHaveBeenCalledExactlyOnceWith("2026-12-23");
  rerender(<DatePicker value="2024-10-08" onChange={change} />);
  expect(screen.getByRole("textbox")).toHaveValue("08/10/2024");
});
