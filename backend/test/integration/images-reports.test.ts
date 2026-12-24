/** Build plan M5.1 / M5.6 — project image uploads (presign → confirm → worker) and completion reports. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { CompletionReport, ImagePresigned, JobStatus, Project, ProjectImage } from "@hope/shared";
import { drainJobs, holdJobs } from "../../src/jobs/queue";
import { setPdfRenderer } from "../../src/lib/browser-pool";
import { sha256 } from "../../src/lib/crypto";
import { setStorage } from "../../src/lib/storage";
import { approveWaiting, Client, clientFor, completedProject, memoryStorage, problem, query, slug, uniquePhone } from "../helpers";

let pm: Client;
let finance: Client;
let viewer: Client;
const { storage, objects } = memoryStorage();

beforeAll(async () => {
  setStorage(storage);
  setPdfRenderer(async (html) => Buffer.from(`%PDF-test\n${html}`));
  ({ client: pm } = await clientFor("project_manager"));
  ({ client: finance } = await clientFor("finance"));
  ({ client: viewer } = await clientFor("viewer"));
});

async function createProject(overrides: Record<string, unknown> = {}): Promise<Project> {
  const res = await pm.post("/v1/projects", { title: "Photo project", projectType: "Water pump", ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}

/** A real photo-like JPEG carrying EXIF that must not survive processing. */
function jpeg(width = 3000, height = 2000): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 110 } } })
    .withExif({ IFD0: { Copyright: "PRIVATE-EXIF-MARKER", Artist: "Secret Photographer" } })
    .jpeg()
    .toBuffer();
}

/** presign → "browser PUT" (straight into the fake bucket) → confirm → run the job → approved by Manager Operations. */
async function upload(
  project: Project,
  stage: "before" | "during" | "after",
  file: Buffer,
  mimeType = "image/jpeg",
  caption?: string,
): Promise<JobStatus> {
  const presigned = await pm.post(`/v1/projects/${project.id}/images/presign`, { mimeType, bytes: file.length, stage });
  expect(presigned.status, JSON.stringify(presigned.body)).toBe(201);
  const { key } = presigned.body as ImagePresigned;
  await storage.put(key, file, mimeType);
  const confirmed = await pm.post(`/v1/projects/${project.id}/images/confirm`, { key, caption });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(202);
  await drainJobs();
  await approveWaiting(project.id);
  return (await pm.get(`/v1/jobs/${confirmed.body.jobId}`)).body as JobStatus;
}

const listImages = async (project: Project, client = pm) =>
  (await client.get(`/v1/projects/${project.id}/images`)).body.data as ProjectImage[];

describe("image upload", () => {
  it("presigns a five-minute, single-object upload into quarantine", async () => {
    const project = await createProject();
    const res = await pm.post(`/v1/projects/${project.id}/images/presign`, {
      mimeType: "image/png",
      bytes: 123_456,
      stage: "before",
    });
    expect(res.status).toBe(201);
    const { key, uploadUrl } = res.body as ImagePresigned;
    expect(key).toMatch(new RegExp(`^quarantine/project-uploads/${project.id}/s-[0-9a-f-]{36}/before/image/[0-9a-f-]{36}$`));
    expect(uploadUrl).toContain("type=image/png&bytes=123456&expires=300");
  });

  it("422 for a disallowed type, an oversized file or a bad stage; 404, 403 and 401", async () => {
    const project = await createProject();
    const url = `/v1/projects/${project.id}/images/presign`;
    const ok = { mimeType: "image/jpeg", bytes: 1000, stage: "after" };
    for (const bad of [
      { ...ok, mimeType: "image/gif" },
      { ...ok, mimeType: "application/pdf" },
      { ...ok, bytes: 10 * 1024 * 1024 + 1 },
      { ...ok, bytes: 0 },
      { ...ok, stage: "later" },
    ]) {
      expect((await pm.post(url, bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect((await pm.post(`/v1/projects/${randomUUID()}/images/presign`, ok)).status).toBe(404);
    expect((await finance.post(url, ok)).status).toBe(403);
    expect((await viewer.post(url, ok)).status).toBe(403);
    expect((await new Client().get(`/v1/projects/${project.id}/images`)).status).toBe(401);
  });

  it("publishes re-encoded WebP variants without metadata and removes the original", async () => {
    const project = await createProject();
    const job = await upload(project, "after", await jpeg(), "image/jpeg", "Pump installed");
    expect(job).toMatchObject({ state: "completed", result: { accepted: true } });

    const [image] = await listImages(project, viewer);
    expect(image).toMatchObject({
      projectId: project.id,
      stage: "after",
      caption: "Pump installed",
      sortOrder: 0,
      widthPx: 2560,
      heightPx: 1707,
    });
    const base = /\/projects\/[0-9a-f-]+\/[0-9a-f-]+(?=\/400\.webp)/.exec(image!.urls.thumb)![0].slice(1);
    expect(image!.urls.thumb).toContain(`${base}/400.webp?expires=300`);
    expect(image!.urls.full).toContain(`${base}/2560.webp?expires=300`);

    expect([...objects.keys()].filter((k) => k.startsWith("quarantine/") && k.includes(project.id))).toEqual([]);
    for (const width of [400, 1200, 2560]) {
      const stored = objects.get(`${base}/${width}.webp`);
      expect(stored?.contentType).toBe("image/webp");
      const meta = await sharp(stored!.body).metadata();
      expect(meta).toMatchObject({ format: "webp", width });
      expect(meta.exif).toBeUndefined();
      expect(stored!.body.includes("PRIVATE-EXIF-MARKER")).toBe(false);
    }

    const [row] = await query<{ mime_type: string; storage_key: string; bytes: number }>(
      "SELECT mime_type, storage_key, bytes FROM project_images WHERE id = $1",
      [image!.id],
    );
    expect(row).toEqual({
      mime_type: "image/webp",
      storage_key: `${base}/2560.webp`,
      bytes: objects.get(`${base}/2560.webp`)!.body.length,
    });
  });

  it("does not enlarge small images and orders uploads within a stage", async () => {
    const project = await createProject();
    await upload(project, "before", await jpeg(800, 600));
    await upload(project, "before", await sharp({ create: { width: 500, height: 500, channels: 4, background: "#fff" } }).png().toBuffer(), "image/png");
    await upload(project, "after", await jpeg(640, 480));

    const images = await listImages(project);
    expect(images.map((i) => [i.stage, i.sortOrder, i.widthPx])).toEqual([
      ["before", 0, 800],
      ["before", 1, 500],
      ["after", 0, 640],
    ]);
  });

  it("rejects a file that is not really an image, whatever type was declared", async () => {
    const project = await createProject();
    const fake = Buffer.from("<html><script>alert(1)</script></html>".repeat(20));
    const job = await upload(project, "after", fake, "image/jpeg");
    expect(job).toMatchObject({
      state: "completed",
      result: { accepted: false, reason: "The file is not a JPEG, PNG or WebP image" },
    });
    // A JPEG header followed by rubbish passes the sniff but not the decoder.
    const truncated = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("not image data".repeat(50))]);
    const second = await upload(project, "after", truncated, "image/jpeg");
    expect(second.result).toEqual({ accepted: false, reason: "The image could not be read" });

    expect(await listImages(project)).toEqual([]);
    expect([...objects.keys()].filter((k) => k.includes(project.id))).toEqual([]);
  });

  it("422 when the confirmed key belongs to another project or is not a quarantine key", async () => {
    const mine = await createProject();
    const other = await createProject();
    const presigned = await pm.post(`/v1/projects/${other.id}/images/presign`, {
      mimeType: "image/jpeg",
      bytes: 10,
      stage: "after",
    });
    for (const key of [presigned.body.key as string, `projects/${mine.id}/${randomUUID()}/2560.webp`, "../../etc/passwd"]) {
      const res = await pm.post(`/v1/projects/${mine.id}/images/confirm`, { key });
      expect(res.status, key).toBe(422);
      expect(problem(res).errors?.[0]?.path).toBe("key");
    }
    expect((await viewer.post(`/v1/projects/${mine.id}/images/confirm`, { key: presigned.body.key })).status).toBe(403);
  });

  it("edits caption, stage and order; deletes the row and its objects", async () => {
    const project = await createProject();
    const other = await createProject();
    await upload(project, "before", await jpeg(600, 400));
    const [image] = await listImages(project);
    const url = `/v1/projects/${project.id}/images/${image!.id}`;

    const patched = await pm.patch(url, { caption: "Dry well", stage: "during", sortOrder: 3 });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ caption: "Dry well", stage: "during", sortOrder: 3 });
    expect((await pm.patch(url, { caption: null })).body.caption).toBeNull();

    expect((await pm.patch(url, {})).status).toBe(422);
    expect((await pm.patch(url, { sortOrder: -1 })).status).toBe(422);
    expect((await viewer.patch(url, { caption: "x" })).status).toBe(403);
    expect((await finance.delete(url)).status).toBe(403);
    // Not reachable through another project's URL.
    expect((await pm.patch(`/v1/projects/${other.id}/images/${image!.id}`, { caption: "x" })).status).toBe(404);
    const { client: admin } = await clientFor("admin");
    expect((await admin.delete(`/v1/projects/${other.id}/images/${image!.id}`)).status).toBe(404);

    // Removing needs records:remove, which a project manager does not have.
    expect((await pm.delete(url)).status).toBe(403);
    expect((await admin.delete(url)).status).toBe(204);
    expect((await admin.delete(url)).status).toBe(404);
    expect(await listImages(project)).toEqual([]);
    expect([...objects.keys()].filter((k) => k.includes(project.id))).toEqual([]);
  });
});

describe("completion report", () => {
  const base = (project: Project) => `/v1/projects/${project.id}/completion-report`;

  it("requires a completed project with at least one after photo", async () => {
    const open = await createProject();
    await upload(open, "after", await jpeg(400, 300));
    const notCompleted = await pm.post(base(open), {});
    expect(notCompleted.status).toBe(422);
    expect(slug(notCompleted)).toBe("report-not-ready");
    expect(problem(notCompleted).errors?.[0]?.path).toBe("status");

    const noPhoto = await completedProject(pm, finance);
    await upload(noPhoto, "before", await jpeg(400, 300));
    const res = await pm.post(base(noPhoto), {});
    expect(res.status).toBe(422);
    expect(problem(res).errors?.[0]?.path).toBe("images");
    expect((await pm.get(`${base(noPhoto)}/preview`)).status).toBe(422);
    expect((await pm.get(base(noPhoto))).status).toBe(404);
  });

  it("numbers a serial project's report without the donor count, which can change", async () => {
    const project = await completedProject(pm, finance);
    await upload(project, "after", await jpeg(300, 200));
    await query("UPDATE projects SET serial_series = 'H', serial_no = 700178, serial_year = 2026, project_code = 'FH01700178-026' WHERE id = $1", [project.id]);
    const queued = await pm.post(base(project), {});
    expect(queued.status, JSON.stringify(queued.body)).toBe(202);
    expect(queued.body.reportNo).toBe("CR-FH-700178-2026");
    await drainJobs();
  });

  it("generates the PDF with project facts, donors, families and inlined photos", async () => {
    const project = await createProject({
      title: "Hand pump <Tharparkar>",
      estimatedCost: "5000",
      startDate: "2026-01-10",
      deploymentArea: "Sindh",
      address: "Village Chachro",
      representative: "Imran Qureshi",
      latitude: 24.7461,
      longitude: 69.8,
      mapsUrl: "https://maps.google.com/?q=24.7461,69.8",
    });
    await pm.post(`/v1/projects/${project.id}/beneficiaries`, { familyCount: 12 });
    await pm.post(`/v1/projects/${project.id}/beneficiaries`, { familyCount: 5 });
    await upload(project, "before", await jpeg(900, 600), "image/jpeg", "Before <the> work");
    await upload(project, "after", await jpeg(900, 600), "image/jpeg", "Water flowing");

    const donor = await finance.post("/v1/donors", { phone: uniquePhone(), fullName: "Report Donor & Sons" });
    const donation = await finance.post(
      "/v1/donations",
      { donorId: donor.body.id, donationDate: "2026-01-05", amount: "5000" },
      { "Idempotency-Key": randomUUID() },
    );
    // The estimated cost is allocated in full, then the project is completed.
    expect(
      (await finance.post("/v1/allocations", { donationId: donation.body.id, projectId: project.id, amount: "5000" })).status,
    ).toBe(201);
    expect((await pm.patch(`/v1/projects/${project.id}`, { status: "completed", completionDate: "2026-03-15" })).status).toBe(200);

    const release = holdJobs();
    const queued = await pm.post(base(project), { summary: "Clean water for the village.\nSecond line <b>bold</b>." });
    expect(queued.status).toBe(202);
    const reportNo = `CR-${project.projectCode.slice(3)}`;
    expect(queued.body.reportNo).toBe(reportNo);
    expect((await viewer.get(base(project))).body as CompletionReport).toMatchObject({
      reportNo,
      familiesServed: 17,
      pdfReady: false,
    });
    expect((await viewer.get(`${base(project)}/download`)).status).toBe(409);
    release();
    await drainJobs();

    expect((await pm.get(`/v1/jobs/${queued.body.jobId}`)).body).toMatchObject({
      state: "completed",
      result: { projectId: project.id, reportNo },
    });
    const stored = objects.get(`reports/2026/${reportNo}.pdf`);
    expect(stored?.contentType).toBe("application/pdf");
    const html = stored!.body.toString("utf8");
    for (const expected of [
      reportNo,
      project.projectCode,
      "Hand pump &lt;Tharparkar&gt;",
      "Water pump",
      "Sindh",
      "Village Chachro",
      "Imran Qureshi",
      "24.746100, 69.800000",
      "https://maps.google.com/?q=24.7461,69.8",
      "10 January 2026",
      "15 March 2026",
      "Report Donor &amp; Sons",
      "<b>17</b>",
      "Second line &lt;b&gt;bold&lt;/b&gt;.",
      "Before &lt;the&gt; work",
      "Water flowing",
    ]) {
      expect(html, expected).toContain(expected);
    }
    expect(html.match(/src="data:image\/webp;base64,/g)).toHaveLength(2);
    expect(html).not.toContain("<b>bold</b>");

    const report = (await viewer.get(base(project))).body as CompletionReport;
    expect(report.pdfReady).toBe(true);
    const [row] = await query<{ hash: string }>(
      "SELECT encode(sha256, 'hex') AS hash FROM completion_reports WHERE project_id = $1",
      [project.id],
    );
    expect(row?.hash).toBe(sha256(stored!.body).toString("hex"));

    const download = await viewer.get(`${base(project)}/download`);
    expect(download.status).toBe(302);
    expect(download.headers.location).toBe(`https://storage.test/reports/2026/${reportNo}.pdf?expires=60&name=${reportNo}.pdf`);
  });

  it("previews with the summary being typed; generating again replaces the report", async () => {
    const project = await completedProject(pm, finance);
    await upload(project, "after", await jpeg(400, 300));

    const preview = await pm.get(`${base(project)}/preview?summary=${encodeURIComponent("Draft <i>text</i>")}`);
    expect(preview.status).toBe(200);
    expect(preview.headers["content-type"]).toMatch(/^text\/html/);
    expect(preview.headers["content-security-policy"]).toContain("sandbox");
    expect(preview.text).toContain("Draft &lt;i&gt;text&lt;/i&gt;");

    expect((await pm.post(base(project), { summary: "First version" })).status).toBe(202);
    await drainJobs();
    expect((await pm.post(base(project), { summary: "Second version" })).status).toBe(202);
    await drainJobs();

    const report = (await pm.get(base(project))).body as CompletionReport;
    expect(report).toMatchObject({ summary: "Second version", pdfReady: true });
    const rows = await query("SELECT 1 FROM completion_reports WHERE project_id = $1", [project.id]);
    expect(rows).toHaveLength(1);
    // Without a query parameter the preview uses the stored summary.
    expect((await pm.get(`${base(project)}/preview`)).text).toContain("Second version");
  });

  it("only roles with reports:generate can generate or preview; everyone with projects:read can download", async () => {
    const project = await completedProject(pm, finance);
    await upload(project, "after", await jpeg(400, 300));
    for (const client of [finance, viewer]) {
      expect((await client.post(base(project), {})).status).toBe(403);
      expect((await client.get(`${base(project)}/preview`)).status).toBe(403);
    }
    expect((await pm.post(base(project), {})).status).toBe(202);
    await drainJobs();
    expect((await finance.get(`${base(project)}/download`)).status).toBe(302);
    expect((await pm.post(`/v1/projects/${randomUUID()}/completion-report`, {})).status).toBe(404);
    expect((await pm.post(base(project), { summary: "x".repeat(4001) })).status).toBe(422);
  });
});
