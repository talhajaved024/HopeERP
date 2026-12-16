import type { RequestHandler } from "express";
import type { ReceiptIssue, ReceiptListQuery, ReceiptVoid, ReceiptWhatsappSend } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";
import { recordRead } from "../audit/reads";
import { assertInScope, scopeOf } from "../access/scope";

type IdParams = { id: string };

/**
 * The preview is a complete document with an inline <style> block and (optionally) an inline
 * data-URI logo, shown inside a sandboxed frame by the portal. Nothing else may load or run.
 */
const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox";

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, ReceiptListQuery>(req);
  res.json(await service.listReceipts(query, await scopeOf(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const scope = await scopeOf(req);
  await assertInScope(scope, "receipt", params.id);
  res.json(await service.getReceipt(params.id, scope));
};

export const issue: RequestHandler = async (req, res) => {
  const { body } = input<ReceiptIssue>(req);
  await assertInScope(await scopeOf(req), "donation", body.donationId);
  res.status(202).json(await service.issueReceipt(body, actorOf(req)));
};

export const email: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "receipt", params.id);
  res.status(202).json(await service.emailReceipt(params.id, actorOf(req)));
};

export const whatsappPreview: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  const scope = await scopeOf(req);
  await assertInScope(scope, "receipt", params.id);
  res.set("Cache-Control", "no-store").json(await service.whatsappPreview(params.id, scope));
};

export const whatsapp: RequestHandler = async (req, res) => {
  const { body, params } = input<ReceiptWhatsappSend, unknown, IdParams>(req);
  const scope = await scopeOf(req);
  await assertInScope(scope, "receipt", params.id);
  res.json(await service.sendWhatsapp(params.id, body, actorOf(req), scope));
};

export const voidReceipt: RequestHandler = async (req, res) => {
  const { body, params } = input<ReceiptVoid, unknown, IdParams>(req);
  const scope = await scopeOf(req);
  await assertInScope(scope, "receipt", params.id);
  res.json(await service.voidReceipt(params.id, body.reason, actorOf(req), scope));
};

export const download: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "receipt", params.id);
  const url = await service.downloadUrl(params.id);
  await recordRead(req, "DOWNLOAD", "receipts", params.id);
  res.set("Cache-Control", "no-store").redirect(302, url);
};

export const preview: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  await assertInScope(await scopeOf(req), "receipt", params.id);
  const html = await service.previewHtml(params.id);
  await recordRead(req, "VIEW", "receipts", params.id);
  res
    .set({ "Content-Security-Policy": PREVIEW_CSP, "Cache-Control": "no-store" })
    .type("html")
    .send(html);
};
