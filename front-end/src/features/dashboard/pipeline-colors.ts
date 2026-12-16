import type { LookupTone } from "@hope/shared";

/**
 * Chart colour of a status, by its tone (from app.status_labels). Kept apart from the chart
 * module so the legend does not pull the chart library in.
 */
export const TONE_COLORS: Record<LookupTone, string> = {
  neutral: "var(--text-muted)",
  primary: "var(--primary)",
  info: "var(--info)",
  warning: "var(--warning)",
  success: "var(--success)",
  danger: "var(--danger)",
};
