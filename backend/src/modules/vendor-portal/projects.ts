import { and, desc, eq, sql } from "drizzle-orm";
import type { ImagePresigned, ProjectUploadCreate, ProjectUploadPresign, UploadInReview, VendorFamily, VendorProject, VendorProjectDetail } from "@hope/shared";
import { db } from "../../db/client";
import { projects } from "../../db/tables";
import { notFound } from "../../lib/problem";
import { limitVendorUpload } from "../../middleware/rate-limit";
import { getCatalog } from "../lookups/catalog";
import * as families from "../media-review/families";
import * as uploads from "../media-review/uploads";
import { projectClosed } from "./service";

/**
 * What a vendor can read and send. Every query starts from `vendor_id = <the signed-in vendor>`: another
 * vendor's project is "not found". Left out on purpose: donors, money, beneficiaries others added, and staff.
 */
const vendorProjects = (vendorId: string, projectId?: string) =>
  db
    .select({
      id: projects.id,
      projectCode: projects.projectCode,
      title: projects.title,
      projectType: projects.projectType,
      deploymentArea: projects.deploymentArea,
      status: projects.status,
      startDate: projects.startDate,
      completionDate: projects.completionDate,
      uploads: sql<VendorProject["uploads"]>`(
        SELECT json_build_object(
          'waiting', count(*) FILTER (WHERE x.status IN ('processing', 'pending')),
          'approved', count(*) FILTER (WHERE x.status = 'approved'),
          'rejected', count(*) FILTER (WHERE x.status IN ('rejected', 'failed')))
        FROM app.project_uploads x WHERE x.project_id = "app"."projects"."id" AND x.vendor_id = ${vendorId}::uuid)`,
    })
    .from(projects)
    .where(and(eq(projects.vendorId, vendorId), projectId ? eq(projects.id, projectId) : undefined))
    .orderBy(desc(projects.createdAt), desc(projects.id));

async function find(vendorId: string, projectId?: string): Promise<VendorProject[]> {
  const [rows, catalog] = await Promise.all([vendorProjects(vendorId, projectId), getCatalog()]);
  return rows.map((p) => ({
    ...p,
    statusLabel: catalog.statuses.project_status.find((s) => s.code === p.status)?.label ?? p.status,
    canSend: p.status !== "cancelled",
  }));
}

async function assigned(vendorId: string, projectId: string): Promise<VendorProject> {
  const [project] = await find(vendorId, projectId);
  if (!project) throw notFound("Project");
  return project;
}

async function open(vendorId: string, projectId: string): Promise<VendorProject> {
  const project = await assigned(vendorId, projectId);
  if (!project.canSend) throw projectClosed();
  return project;
}

export const listProjects = async (vendorId: string): Promise<{ data: VendorProject[] }> => ({ data: await find(vendorId) });

export async function getProject(vendorId: string, projectId: string): Promise<VendorProjectDetail> {
  const project = await assigned(vendorId, projectId);
  const [media, own] = await Promise.all([uploads.listOwn(projectId, { vendorId }, { approvedToo: true }), families.listOwnFamilies(projectId, vendorId)]);
  return { ...project, media, families: own };
}

const actor = (ip: string | null) => ({ id: null, ip });

export async function presign(vendorId: string, projectId: string, body: ProjectUploadPresign): Promise<ImagePresigned> {
  await limitVendorUpload(vendorId);
  await open(vendorId, projectId);
  return uploads.presignUpload(projectId, body, { vendorId });
}

export async function addUpload(vendorId: string, projectId: string, body: ProjectUploadCreate, ip: string | null): Promise<UploadInReview> {
  await open(vendorId, projectId);
  return (await uploads.createUpload(projectId, body, { vendorId }, actor(ip))).upload;
}

export const withdrawUpload = (vendorId: string, id: string, ip: string | null) => uploads.withdraw(id, { vendorId }, actor(ip));

export async function addFamily(vendorId: string, projectId: string, body: VendorFamily, key: string, ip: string | null) {
  return families.addFamily(await open(vendorId, projectId), vendorId, body, key, actor(ip));
}

export const withdrawFamily = (vendorId: string, id: string, ip: string | null) => families.withdrawFamily(id, vendorId, actor(ip));
