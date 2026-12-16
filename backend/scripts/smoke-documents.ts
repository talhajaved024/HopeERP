/**
 * Manual check of the real document pipeline against the local support services
 * (`docker compose up -d`): Chromium → PDF, object storage, SMTP. Touches no database rows.
 *
 *   npm run smoke:documents -w backend
 */
import { getEnv } from "../src/config/env";
import { closeBrowser, renderPdf } from "../src/lib/browser-pool";
import { getMailer } from "../src/lib/mailer";
import { getStorage, prepareStorage } from "../src/lib/storage";
import { receiptHtml } from "../src/modules/receipts/document";

const env = getEnv();
const step = (label: string, detail: string) => console.warn(`ok  ${label.padEnd(18)} ${detail}`);

const html = receiptHtml({
  id: "00000000-0000-0000-0000-000000000000",
  receiptNo: "RCPT-0000-000000",
  donationId: "00000000-0000-0000-0000-000000000000",
  issuedOn: "2026-08-03",
  amount: "150000.00",
  currency: "PKR",
  status: "issued",
  voidedReason: null,
  storageKey: "smoke/receipt.pdf",
  donorName: "Smoke Test <Donor>",
  donorCode: "DN-000000",
  donorEmail: "donor@example.org",
  donorPhone: "0300 1234567",
  donorGender: "female",
  donorCity: "Lahore",
  donorCountry: "PK",
  purpose: "Pipeline check",
  issuedByName: "Smoke Test",
  representativeName: "Smoke Representative",
  payment: { method: "bank_transfer", methodLabel: "Bank transfer", transactionRef: "TX-SMOKE", paymentDate: "2026-08-03" },
  projects: [
    { projectCode: "HP-0000-0000", title: "Sample", typeLabel: "Water", deploymentArea: "Tharparkar", address: null },
  ],
});

try {
  const pdf = await renderPdf(html);
  if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("renderer did not return a PDF");
  step("chromium → pdf", `${pdf.length} bytes`);

  const prepared = await prepareStorage();
  if (prepared !== "ready") throw new Error(`object storage is ${prepared} (S3_* in .env, docker compose up -d)`);
  const key = "smoke/receipt.pdf";
  await getStorage().put(key, pdf, "application/pdf");
  const back = await getStorage().get(key);
  if (!back.equals(pdf)) throw new Error("stored object differs from what was uploaded");
  step("storage put/get", `${env.s3?.endpoint}/${env.s3?.bucket}/${key}`);

  const url = await getStorage().signedGetUrl(key, 60, { downloadName: "smoke.pdf" });
  const signed = await fetch(url);
  if (!signed.ok) throw new Error(`signed URL answered ${signed.status}`);
  const unsigned = await fetch(url.split("?")[0] ?? url);
  if (unsigned.ok) throw new Error("the object is readable WITHOUT a signature — the bucket is public");
  step("signed url", `200 with signature, ${unsigned.status} without`);

  // Browser upload path: CORS preflight from the portal origin, then a presigned PUT that is
  // only valid for the declared content type.
  const origin = env.corsOrigins[0] ?? "http://localhost:3200";
  const uploadKey = "quarantine/smoke/upload.bin";
  const uploadUrl = await getStorage().presignedPutUrl(uploadKey, "image/jpeg", 4, 300);
  const preflight = await fetch(uploadUrl, {
    method: "OPTIONS",
    headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
  });
  if (!preflight.ok || !preflight.headers.get("access-control-allow-origin")) {
    throw new Error(`CORS preflight from ${origin} answered ${preflight.status}`);
  }
  const body = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const wrongType = await fetch(uploadUrl, { method: "PUT", body, headers: { origin, "content-type": "text/html" } });
  if (wrongType.ok) throw new Error("storage accepted an upload with a different content type than was signed");
  const upload = await fetch(uploadUrl, { method: "PUT", body, headers: { origin, "content-type": "image/jpeg" } });
  if (!upload.ok) throw new Error(`presigned PUT answered ${upload.status}`);
  await getStorage().remove(uploadKey);
  step("presigned upload", `preflight ${preflight.status}, PUT ${upload.status}, wrong type ${wrongType.status}`);

  if (!env.smtpUrl) throw new Error("SMTP_URL is not set");
  await getMailer().send({
    to: "donor@example.org",
    subject: "HOPE ERP smoke test receipt",
    text: "Sent by scripts/smoke-documents.ts",
    attachments: [{ filename: "smoke.pdf", content: pdf, contentType: "application/pdf" }],
  });
  step("smtp", "message accepted");
} finally {
  await closeBrowser();
}
