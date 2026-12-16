import { db } from "../db/client";
import { withAuditTx } from "../db/tx";
import { getEnv } from "../config/env";
import { getMailer } from "../lib/mailer";
import { getStorage } from "../lib/storage";
import { formatDocumentMoney } from "../modules/receipts/document";
import * as receiptsRepo from "../modules/receipts/repository";
import type { EmailJob } from "../modules/receipts/service";
import type { Processor } from "./queue";

type EmailResult = { sent: boolean; reason?: string };

/**
 * Sends one message. Receipt emails are built here, at send time, from the stored PDF — so a
 * receipt voided while the job waited in the queue is never sent.
 */
export const emailProcessor: Processor<EmailJob, EmailResult> = async (job) => {
  if (job.kind === "plain") {
    await getMailer().send({ to: job.to, subject: job.subject, text: job.text });
    return { sent: true };
  }

  const data = await receiptsRepo.documentData(db, job.receiptId);
  if (!data) throw new Error(`Receipt ${job.receiptId} not found`);
  if (data.status === "voided") return { sent: false, reason: "voided" };
  if (!data.donorEmail) return { sent: false, reason: "no-email" };

  const org = getEnv().org.name;
  const pdf = await getStorage().get(data.storageKey);
  await getMailer().send({
    to: data.donorEmail,
    subject: `Your donation receipt ${data.receiptNo} — ${org}`,
    text:
      `Dear ${data.donorName},\n\n` +
      `Thank you for your donation of ${formatDocumentMoney(data.amount, data.currency)} to ${org}. ` +
      `Your receipt ${data.receiptNo} is attached.\n\n` +
      `With gratitude,\n${org}`,
    attachments: [{ filename: `${data.receiptNo}.pdf`, content: pdf, contentType: "application/pdf" }],
  });
  await withAuditTx({ id: job.actorId, ip: null }, (tx) => receiptsRepo.markEmailed(tx, data.id));
  return { sent: true };
};
