"use client";

import { useState } from "react";
import { DayPicker, TZDate } from "react-day-picker";
import { todayIsoDate } from "@/lib/format";
import { Select } from "./select";
import { Button } from "./button";
import { months } from "./date-text";

// Only the DayPicker boundary uses date objects. Pin both directions to the same zone.
function calendarDay(iso: string) {
  return new TZDate(iso + "T12:00:00Z", "UTC");
}
function dayText(day: Date) {
  return [
    String(day.getUTCFullYear()).padStart(4, "0"),
    String(day.getUTCMonth() + 1).padStart(2, "0"),
    String(day.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

export function Calendar({
  value,
  min,
  max,
  required,
  choose,
}: {
  value: string;
  min?: string;
  max?: string;
  required?: boolean;
  choose: (day: string) => void;
}) {
  const today = todayIsoDate();
  const [month, setMonth] = useState(() => (value || today).slice(0, 7));
  const year = Number(month.slice(0, 4));
  const first = min ? Number(min.slice(0, 4)) : Math.max(1, Math.min(year, Number(today.slice(0, 4))) - 100);
  const last = max ? Number(max.slice(0, 4)) : Math.min(9999, Math.max(year, Number(today.slice(0, 4))) + 10);
  function change(next: string) {
    setMonth(
      min && next < min.slice(0, 7)
        ? min.slice(0, 7)
        : max && next > max.slice(0, 7)
          ? max.slice(0, 7)
          : next,
    );
  }
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-[1fr_6.5rem] gap-2">
        <Select
          aria-label="Month"
          value={month.slice(5)}
          onChange={(m) => change(month.slice(0, 5) + m)}
          className="h-11 text-base"
        >
          {months.map((label, index) => {
            const number = String(index + 1).padStart(2, "0");
            const candidate = month.slice(0, 5) + number;
            return (
              <option
                key={label}
                value={number}
                disabled={!!((min && candidate < min.slice(0, 7)) || (max && candidate > max.slice(0, 7)))}
              >
                {label}
              </option>
            );
          })}
        </Select>
        <Select
          aria-label="Year"
          value={month.slice(0, 4)}
          onChange={(y) => change(y + month.slice(4))}
          className="h-11 text-base"
        >
          {Array.from({ length: last - first + 1 }, (_, i) => {
            const y = String(first + i).padStart(4, "0");
            return (
              <option key={y} value={y}>
                {y}
              </option>
            );
          })}
        </Select>
      </div>
      <DayPicker
        mode="single"
        labels={{
          labelDayButton: (day, modifiers) =>
            [
              day.toLocaleDateString("en-GB", { dateStyle: "full", timeZone: "UTC" }),
              modifiers.today && "Today",
              modifiers.selected && "Selected",
            ]
              .filter(Boolean)
              .join(", "),
        }}
        timeZone="UTC"
        weekStartsOn={0}
        today={calendarDay(today)}
        autoFocus
        month={calendarDay(month + "-01")}
        onMonthChange={(day) => change(dayText(day).slice(0, 7))}
        selected={value ? calendarDay(value) : undefined}
        onSelect={(_, day) => choose(dayText(day))}
        startMonth={min ? calendarDay(min) : undefined}
        endMonth={max ? calendarDay(max) : undefined}
        disabled={[
          ...(min ? [{ before: calendarDay(min) }] : []),
          ...(max ? [{ after: calendarDay(max) }] : []),
        ]}
        classNames={{
          nav: "flex justify-between [&_svg]:size-4 [&_svg]:fill-current",
          button_previous:
            "grid size-11 place-items-center rounded-input hover:bg-muted aria-disabled:opacity-40",
          button_next:
            "grid size-11 place-items-center rounded-input hover:bg-muted aria-disabled:opacity-40",
          month: "relative",
          month_caption:
            "pointer-events-none absolute -top-11 flex h-11 w-full items-center justify-center text-sm font-semibold",
          month_grid: "w-full table-fixed text-center",
          weekday: "h-8 text-xs font-medium text-muted-fg",
          day: "p-0",
          day_button:
            "h-11 w-full rounded-input text-base tabular-nums enabled:hover:ring-2 enabled:hover:ring-primary disabled:opacity-40",
          selected: "[&>button]:bg-primary-solid [&>button]:text-primary-solid-fg",
          today: "[&>button]:font-bold [&>button]:underline [&>button]:underline-offset-4",
        }}
      />
      <div className="flex justify-between">
        <Button
          variant="ghost"
          className="h-11 text-base"
          disabled={!!((min && today < min) || (max && today > max))}
          onClick={() => choose(today)}
        >
          Today
        </Button>
        {!required && (
          <Button variant="ghost" className="h-11 text-base" onClick={() => choose("")}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}
