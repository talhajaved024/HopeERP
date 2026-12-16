const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion"];

/** Major-unit name and minor-unit name for the currencies HOPE Club receives. */
const CURRENCY_WORDS: Record<string, [major: string, minor: string]> = {
  PKR: ["Pakistani rupees", "paisa"],
  USD: ["US dollars", "cents"],
  GBP: ["pounds sterling", "pence"],
  EUR: ["euros", "cents"],
  AED: ["UAE dirhams", "fils"],
  SAR: ["Saudi riyals", "halalas"],
};

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
    n %= 100;
  }
  if (n >= 20) {
    const tens = TENS[Math.floor(n / 10)] ?? "";
    parts.push(n % 10 ? `${tens}-${ONES[n % 10]}` : tens);
  } else if (n > 0) {
    parts.push(ONES[n] ?? "");
  }
  return parts.join(" ");
}

/** Whole number (digits only, up to 12) in English words. Works on the string, never a float. */
export function integerToWords(digits: string): string {
  const clean = digits.replace(/^0+(?=\d)/, "");
  if (!/^\d{1,12}$/.test(clean)) throw new Error("integerToWords expects up to 12 digits");
  if (clean === "0") return "zero";
  const groups: number[] = [];
  for (let end = clean.length; end > 0; end -= 3) groups.push(Number(clean.slice(Math.max(0, end - 3), end)));
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i] ?? 0;
    if (group === 0) continue;
    parts.push([below1000(group), SCALES[i]].filter(Boolean).join(" "));
  }
  return parts.join(" ");
}

/**
 * "150000.00", "PKR" → "One hundred fifty thousand Pakistani rupees only".
 * "1250.50", "USD"   → "One thousand two hundred fifty US dollars and fifty cents only".
 */
export function amountInWords(amount: string, currency: string): string {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) throw new Error("amountInWords expects a decimal string");
  const [major, minor] = CURRENCY_WORDS[currency] ?? [currency, "hundredths"];
  const minorDigits = (match[2] ?? "").padEnd(2, "0");
  let words = `${integerToWords(match[1] ?? "0")} ${major}`;
  if (Number(minorDigits) > 0) words += ` and ${integerToWords(minorDigits)} ${minor}`;
  words += " only";
  return words.charAt(0).toUpperCase() + words.slice(1);
}
