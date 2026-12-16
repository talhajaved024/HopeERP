/**
 * npm run docs:pdf — renders the hand-off documents in hope-erp/docs to PDF.
 *
 *   hope-erp/docs/deployment-vps.md    →  HOPE-ERP_5_VPS_Deployment_Guide.pdf
 *   hope-erp/docs/load-test-report.md  →  HOPE-ERP_6_Load_Test_Report.pdf
 *   hope-erp/docs/test-report-2026-11-29.md  →  HOPE-ERP_7_Test_Report_2026-11-29.pdf
 *   hope-erp/docs/client-overview.md   →  HOPE-ERP_8_Client_Overview.pdf
 *
 * The Markdown file is the source; the PDF is generated, never edited. Uses the Playwright
 * Chromium the project already installs for receipt PDFs, and a small converter for the subset of
 * Markdown these documents use: headings, paragraphs, (nested) lists, tables, fenced code,
 * block quotes, `code`, **bold** and [links](url). No extra dependencies.
 *
 * `npm run docs:pdf -- --html <dir>` also writes the intermediate HTML there, for reviewing the layout.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const htmlFlag = process.argv.indexOf("--html");
const htmlDir = htmlFlag >= 0 ? process.argv[htmlFlag + 1] : undefined;
const DOCUMENTS = [
  { source: "hope-erp/docs/deployment-vps.md", output: "HOPE-ERP_5_VPS_Deployment_Guide.pdf" },
  { source: "hope-erp/docs/load-test-report.md", output: "HOPE-ERP_6_Load_Test_Report.pdf" },
  { source: "hope-erp/docs/test-report-2026-11-29.md", output: "HOPE-ERP_7_Test_Report_2026-11-29.pdf" },
  { source: "hope-erp/docs/client-overview.md", output: "HOPE-ERP_8_Client_Overview.pdf" },
];

const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `code` first (its content is literal), then **bold** and [links](url) in the rest. */
function inline(text) {
  return text
    .split(/(`[^`]*`)/)
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`") && part.length > 1) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      return escapeHtml(part)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, href) => `<a href="${href}">${label}</a>`);
    })
    .join("");
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const TABLE_RULE = /^\|[\s\-:|]+\|\s*$/;
const isBlockStart = (line) => /^(#{1,6}\s|```|>|\|)/.test(line) || LIST_ITEM.test(line);

function renderList(items) {
  let i = 0;
  const build = (indent) => {
    const first = items[i];
    const tag = first.ordered ? "ol" : "ul";
    const start = first.ordered && first.number !== 1 ? ` start="${first.number}"` : "";
    let html = `<${tag}${start}>`;
    while (i < items.length && items[i].indent === indent) {
      const item = items[i++];
      html += `<li>${inline(item.text)}`;
      if (i < items.length && items[i].indent > indent) html += build(items[i].indent);
      html += "</li>";
    }
    return `${html}</${tag}>`;
  };
  let html = "";
  while (i < items.length) html += build(items[i].indent);
  return html;
}

function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
    } else if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const body = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) body.push(lines[i]);
      i++;
      out.push(`<pre data-lang="${escapeHtml(lang)}"><code>${escapeHtml(body.join("\n"))}</code></pre>`);
    } else if (/^#{1,6}\s/.test(line)) {
      const [, hashes, text] = /^(#{1,6})\s+(.*)$/.exec(line);
      const level = hashes.length;
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i++;
    } else if (line.startsWith("|") && TABLE_RULE.test(lines[i + 1] ?? "")) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push(cells(lines[i]));
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>",
      );
    } else if (line.startsWith(">")) {
      const body = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) body.push(lines[i].replace(/^>\s?/, ""));
      out.push(`<blockquote><p>${inline(body.join(" "))}</p></blockquote>`);
    } else if (LIST_ITEM.test(line)) {
      const items = [];
      for (; i < lines.length; i++) {
        const current = lines[i];
        const match = LIST_ITEM.exec(current);
        if (match) {
          items.push({ indent: match[1].length, ordered: /\d/.test(match[2]), number: Number.parseInt(match[2], 10) || 1, text: match[3] });
        } else if (/^\s+\S/.test(current) && items.length > 0) {
          items[items.length - 1].text += ` ${current.trim()}`;
        } else {
          break;
        }
      }
      out.push(renderList(items));
    } else {
      const body = [];
      for (; i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i]); i++) body.push(lines[i].trim());
      out.push(`<p>${inline(body.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}

const STYLE = `
  @page { size: A4; margin: 18mm 16mm 20mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; font-size: 10pt; line-height: 1.5; color: #1c2430; }
  h1 { font-size: 21pt; color: #0f3d3a; margin: 0 0 6pt; line-height: 1.2; }
  h1 + p, h1 + p + p { color: #4a5565; }
  h2 { font-size: 14pt; color: #0f3d3a; border-bottom: 1.5pt solid #2a9d8f; padding-bottom: 3pt; margin: 20pt 0 8pt; break-after: avoid; }
  h3 { font-size: 11.5pt; color: #1c2430; margin: 14pt 0 5pt; break-after: avoid; }
  p { margin: 0 0 7pt; }
  ul, ol { margin: 0 0 8pt; padding-left: 16pt; }
  li { margin: 2pt 0; }
  li > ul, li > ol { margin: 2pt 0 2pt; }
  code { font-family: "Cascadia Mono", Consolas, "Courier New", monospace; font-size: 8.6pt; background: #eef3f3; border-radius: 3pt; padding: 0.5pt 3pt; }
  pre { background: #12202a; color: #e6edf3; border-radius: 5pt; padding: 8pt 10pt; margin: 4pt 0 10pt; white-space: pre-wrap; word-break: break-all; break-inside: avoid; }
  pre code { background: none; color: inherit; padding: 0; font-size: 8.4pt; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 8.8pt; }
  th, td { border: 0.6pt solid #c9d3d6; padding: 4pt 6pt; text-align: left; vertical-align: top; }
  th { background: #e4f2f0; color: #0f3d3a; }
  tr { break-inside: avoid; }
  blockquote { margin: 6pt 0 10pt; padding: 6pt 10pt; border-left: 3pt solid #e0a100; background: #fff8e6; border-radius: 0 4pt 4pt 0; break-inside: avoid; }
  blockquote p { margin: 0; }
  a { color: #1f6f8b; text-decoration: none; }
`;

async function render(browser, { source, output }) {
  const markdown = await readFile(path.join(root, source), "utf8");
  const title = /^#\s+(.*)$/m.exec(markdown)?.[1] ?? "HOPE Club ERP";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${markdownToHtml(markdown)}</body></html>`;
  if (htmlDir) await writeFile(path.join(htmlDir, output.replace(/\.pdf$/, ".html")), html);
  const page = await browser.newPage();
  // Static, local content only: nothing is fetched while rendering.
  await page.route("**/*", (route) => route.abort());
  await page.setContent(html, { waitUntil: "load" });
  await page.pdf({
    path: path.join(root, output),
    format: "A4",
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: "<div></div>",
    footerTemplate: `<div style="width:100%;font-size:7.5pt;color:#6b7684;padding:0 16mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif"><span>${escapeHtml(title)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
  });
  await page.close();
  console.log(`${source} → ${output}`);
}

const browser = await chromium.launch();
try {
  for (const document of DOCUMENTS) await render(browser, document);
} finally {
  await browser.close();
}
