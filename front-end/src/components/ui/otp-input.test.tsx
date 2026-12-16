import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { OtpInput } from "./otp-input";

function setup() {
  const user = userEvent.setup({ delay: null });
  const change = vi.fn();
  const complete = vi.fn();
  render(<OtpInput autoFocus onChange={change} onComplete={complete} />);
  const box = (index: number) => screen.getByLabelText(`Digit ${index} of 6`);
  const values = () => screen.getAllByRole<HTMLInputElement>("textbox").map((input) => input.value);
  return { user, change, complete, box, values };
}

it("moves through the digits, ignores non-digits and completes only once", async () => {
  const { user, box, change, complete, values } = setup();
  expect(screen.getByRole("group", { name: "6-digit code" })).toBeVisible();
  expect(box(1)).toHaveFocus();
  expect(box(1)).toHaveAttribute("autocomplete", "one-time-code");
  expect(box(1)).toHaveAttribute("inputmode", "numeric");
  await user.keyboard("0a1 23!4");
  expect(box(6)).toHaveFocus();
  expect(complete).not.toHaveBeenCalled();
  await user.keyboard("5");
  expect(values()).toEqual(["0", "1", "2", "3", "4", "5"]);
  expect(change).toHaveBeenLastCalledWith("012345");
  await user.keyboard("5{Home}{End}");
  expect(complete).toHaveBeenCalledTimes(1);
});

it("navigates with arrows, Home and End, and clears the previous digit on empty backspace", async () => {
  const { user, box, values, change } = setup();
  await user.keyboard("123{Backspace}");
  expect(box(3)).toHaveFocus();
  expect(values()).toEqual(["1", "2", "", "", "", ""]);
  await user.keyboard("{ArrowLeft}{Backspace}");
  expect(box(2)).toHaveFocus();
  expect(change).toHaveBeenLastCalledWith("1");
  await user.keyboard("{End}");
  expect(box(6)).toHaveFocus();
  await user.keyboard("{Home}{ArrowRight}");
  expect(box(2)).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(box(3)).toHaveFocus();
  await user.keyboard("{ArrowUp}87{Home}4");
  expect(values()).toEqual(["4", "8", "7", "", "", ""]);
});

it.each(["123456", "123 456"])("accepts a full paste into any box (%s)", async (text) => {
  const { user, box, values, complete } = setup();
  await user.click(box(4));
  for (const invalid of ["12345", "1234567", "123a456", "12-3456"]) await user.paste(invalid);
  expect(values().join("")).toBe("");
  await user.paste(text);
  expect(values().join("")).toBe("123456");
  expect(complete).toHaveBeenCalledTimes(1);
});

it("accepts a single autofill event", () => {
  const { box, change, complete } = setup();
  fireEvent.input(box(1), { target: { value: "012345" } });
  expect(change).toHaveBeenCalledWith("012345");
  expect(complete).toHaveBeenCalledOnce();
});
