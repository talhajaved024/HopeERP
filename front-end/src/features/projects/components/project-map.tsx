"use client";

import { use, useEffect, useRef } from "react";
import Link from "@/components/shell/portal-link";
import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { LookupTone, Project } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLookups } from "@/components/shell/lookups-context";
import { SessionContext } from "@/components/shell/session-context";
import { withViewPrefix } from "@/lib/view-as";

/** Pin colour per status. Colour is never the only signal: the list below names every status. */
/** Pin colour by the status's tone (app.status_labels). */
const PIN_CLASS: Record<LookupTone, string> = {
  neutral: "bg-muted-fg",
  primary: "bg-primary",
  info: "bg-info",
  warning: "bg-warning",
  success: "bg-success",
  danger: "bg-danger",
};

// The worker is served from our own origin (see scripts/copy-map-worker.mjs); the bundler
// breaks MapLibre's own guess at where the file lives.
setWorkerUrl("/vendor/maplibre-gl-worker.mjs");

// Centre of Pakistan — only shown until the pins have been fitted.
const DEFAULT_CENTER: [number, number] = [69.35, 30.38];

type Located = Project & { latitude: number; longitude: number };

function isLocated(project: Project): project is Located {
  return project.latitude !== null && project.longitude !== null;
}

interface ProjectMapProps {
  projects: Project[];
  /** Raster tile URL template, decided on the server (lib/map-config.ts). */
  tileUrl: string;
}

/**
 * Projects on a map (MapLibre GL, loaded lazily by the caller). Each pin is a real link to the
 * project, and the same projects are listed underneath for keyboard and screen-reader users.
 */
export default function ProjectMap({ projects, tileUrl }: ProjectMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const located = projects.filter(isLocated);
  const missing = projects.length - located.length;
  const { status: statusOf } = useLookups();
  // Inside an impersonation view, pins must keep the /view-as/<id> prefix.
  const viewId = use(SessionContext)?.viewAs?.id;

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          base: {
            type: "raster",
            tiles: [tileUrl],
            tileSize: 256,
            attribution: "© OpenStreetMap contributors",
          },
        },
        layers: [{ id: "base", type: "raster", source: "base" }],
      },
      center: DEFAULT_CENTER,
      zoom: 4,
      attributionControl: { compact: true },
    });
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [tileUrl]);

  // Pins follow the filtered list. Keyed on the data that matters so a refetch does not rebuild them.
  const pinKey = located.map((p) => `${p.id}:${p.latitude}:${p.longitude}:${p.status}:${p.projectCode}:${p.title}`).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = located.map((project) => {
      const pin = document.createElement("a");
      const { label, tone } = statusOf(project.status, "project_status");
      pin.href = withViewPrefix(`/projects/${project.id}`, viewId);
      pin.title = `${project.projectCode} — ${project.title} (${label})`;
      pin.setAttribute("aria-label", pin.title);
      pin.className = `block size-4 cursor-pointer rounded-full border-2 border-surface shadow-soft outline-offset-2 ${PIN_CLASS[tone]}`;
      return new Marker({ element: pin }).setLngLat([project.longitude, project.latitude]).addTo(map);
    });

    if (located.length === 1 && located[0]) {
      map.jumpTo({ center: [located[0].longitude, located[0].latitude], zoom: 11 });
    } else if (located.length > 1) {
      const bounds = new LngLatBounds();
      for (const project of located) bounds.extend([project.longitude, project.latitude]);
      map.fitBounds(bounds, { padding: 56, maxZoom: 12, animate: false });
    }
    return () => {
      for (const marker of markers) marker.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pinKey` stands for `located`
  }, [pinKey]);

  return (
    <div>
      <div
        ref={containerRef}
        role="application"
        aria-label={`Map of ${located.length} ${located.length === 1 ? "project" : "projects"}`}
        className="h-[28rem] w-full bg-muted"
      />
      <div className="border-t border-border p-3 sm:p-4">
        <p className="text-sm text-muted">
          {located.length} on the map
          {missing > 0 ? ` · ${missing} without coordinates (add latitude and longitude to show ${missing === 1 ? "it" : "them"})` : ""}
        </p>
        {located.length > 0 ? (
          <ul className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2" aria-label="Projects on the map">
            {located.map((project) => (
              <li key={project.id} className="flex min-w-0 items-center gap-2 text-sm">
                <StatusBadge status={project.status} />
                <Link
                  href={`/projects/${project.id}`}
                  className="truncate rounded-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                >
                  {project.title}
                </Link>
                <CodeText className="shrink-0 text-xs text-muted">{project.projectCode}</CodeText>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
