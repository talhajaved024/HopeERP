export const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function displayDay(value: string) {
  const [y, m, d] = value.split("-");
  return value ? [d, m, y].join("/") : "";
}

/** Civil dates are text. Validate the Gregorian day without converting it to a timestamp. */
export function parseDay(text: string) {
  const match = /^(\d{1,2})(?:\/(\d{1,2})\/|\s+([a-z]{3})\s+)(\d{4})$/i.exec(text.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = match[2]
    ? Number(match[2])
    : months.findIndex((m) => m.slice(0, 3).toLowerCase() === match[3]?.toLowerCase()) + 1;
  const year = Number(match[4]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const end = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (!year || !end || !day || day > end) return null;
  return match[4] + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}
