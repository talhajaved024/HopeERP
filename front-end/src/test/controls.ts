import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { displayDay } from "@/components/ui/date-text";

export async function openChoices(user: UserEvent, trigger: HTMLElement) {
  await user.click(trigger);
  return within(await screen.findByRole("listbox")).findAllByRole("option");
}

export async function chooseOption(user: UserEvent, trigger: HTMLElement, value: string) {
  const options = await openChoices(user, trigger);
  const choice = options.find((option) => option.dataset.option === value || option.textContent === value);
  if (!choice) throw new Error("Option not found: " + value);
  await user.click(choice);
}

export async function typeDate(user: UserEvent, field: HTMLElement, iso: string) {
  await user.clear(field);
  if (iso) await user.type(field, displayDay(iso));
}
