import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

/** Follow only the path on the disposable portal. Never print the token in a polling assertion. */
export async function invitationPath(email: string, previous?: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      () => {
        const lines = readFileSync("e2e/.auth/outbox.jsonl", "utf8").split(/\r?\n/);
        for (const line of lines.reverse()) {
          if (!line) continue;
          const mail: { to: string; text: string } = JSON.parse(line);
          if (mail.to !== email) continue;
          const match = mail.text.match(/\/accept-invite\?token=[\w%-]+/);
          if (match) {
            link = match[0];
            break;
          }
        }
        return Boolean(link && link !== previous);
      },
      { message: "Waiting for the test invitation email" },
    )
    .toBe(true);
  return link;
}
