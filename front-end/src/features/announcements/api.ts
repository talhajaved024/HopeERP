import type { Announcement, AnnouncementCreate, AnnouncementList, AnnouncementUpdate } from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";

/** Admin → Announcements: messages from the club to every donor with a portal account. */
const BASE = "/announcements";

export const announcementsKey = ["announcements"] as const;

export const fetchAnnouncements = (signal?: AbortSignal) => bffGet<AnnouncementList>(BASE, signal);
export const createAnnouncement = (body: AnnouncementCreate) => bffPost<Announcement>(BASE, body);
export const updateAnnouncement = (id: string, body: AnnouncementUpdate) => bffPatch<Announcement>(`${BASE}/${encodeURIComponent(id)}`, body);
export const withdrawAnnouncement = (id: string) => bffPost<Announcement>(`${BASE}/${encodeURIComponent(id)}/withdraw`);
