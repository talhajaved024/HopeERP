import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * In development this file is src/lib/template.ts and the templates are in src/templates; in the
 * production bundle (build.mjs) the code is in dist/ and the templates are copied to
 * dist/templates. TEMPLATE_DIR overrides both.
 */
function templateDir(): string {
  if (process.env.TEMPLATE_DIR) return path.resolve(process.env.TEMPLATE_DIR);
  const bundled = path.resolve(import.meta.dirname, "templates");
  return existsSync(bundled) ? bundled : path.resolve(import.meta.dirname, "../templates");
}

const TEMPLATE_DIR = templateDir();

/** A file shipped with the templates (templates/assets/…): the logo, used by every document. */
export function templateAssetPath(name: string): string {
  return path.join(TEMPLATE_DIR, "assets", name);
}
const cache = new Map<string, string>();

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  // Braces too: a value like "{{orgName}}" must never be read as a placeholder by a later pass.
  "{": "&#123;",
  "}": "&#125;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'{}]/g, (c) => ESCAPES[c] ?? c);
}

export interface TemplateData {
  [key: string]: string | null | undefined | TemplateData[];
}

/**
 * Minimal logic-less templates for documents. There is deliberately no way to emit raw HTML:
 *   {{name}}                      → the value, always HTML-escaped ("" when null/undefined)
 *   {{#if name}} … {{/if}}        → kept only when the value is a non-empty string or list
 *   {{#each list}} … {{/each}}    → the body once per item, with the ITEM's values in scope
 * Blocks do not nest inside a block of the same kind. An unknown placeholder is a programming
 * error and throws, so a typo cannot print a blank.
 */
export function renderString(source: string, data: TemplateData): string {
  const lookup = (key: string) => {
    if (!(key in data)) throw new Error(`Template placeholder "${key}" has no value`);
    return data[key];
  };
  const has = (key: string) => {
    const value = lookup(key);
    return (typeof value === "string" || Array.isArray(value)) && value.length > 0;
  };
  return source
    .replace(/\{\{#each (\w+)\}\}([\s\S]*?)\{\{\/each\}\}/g, (_m, key: string, body: string) => {
      const items = lookup(key);
      if (!Array.isArray(items)) throw new Error(`Template list "${key}" is not a list`);
      return items.map((item) => renderString(body, item)).join("");
    })
    .replace(/\{\{#if (\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, key: string, body: string) => (has(key) ? body : ""))
    .replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
      const value = lookup(key);
      if (Array.isArray(value)) throw new Error(`Template placeholder "${key}" is a list`);
      return value ? escapeHtml(value) : "";
    });
}

export function renderTemplate(name: "receipt.html" | "completion-report.html", data: TemplateData): string {
  let source = cache.get(name);
  if (source === undefined) {
    source = readFileSync(path.join(TEMPLATE_DIR, name), "utf8");
    cache.set(name, source);
  }
  return renderString(source, data);
}
