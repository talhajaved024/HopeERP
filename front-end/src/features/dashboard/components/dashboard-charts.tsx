"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardMonth, LookupTone } from "@hope/shared";
import { formatMoney } from "@/lib/format";
import { TONE_COLORS } from "@/features/dashboard/pipeline-colors";

const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** Chart geometry only — every exact figure is also in the table under the chart. */
const plot = (amount: string) => Number(amount);

const tooltipStyle = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--text)",
  fontSize: 13,
};

export function CollectionsChart({ months, currency }: { months: DashboardMonth[]; currency: string }) {
  const data = months.map((m) => ({
    month: monthLabel.format(new Date(`${m.month}T00:00:00Z`)),
    Pledged: plot(m.pledged),
    Collected: plot(m.collected),
  }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={4}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
        <YAxis
          width={48}
          tickLine={false}
          axisLine={false}
          tick={{ fill: "var(--text-muted)", fontSize: 12 }}
          tickFormatter={(value: number) => compact.format(value)}
        />
        <Tooltip
          cursor={{ fill: "var(--muted)" }}
          contentStyle={tooltipStyle}
          formatter={(value) => formatMoney(Number(value).toFixed(2), currency)}
        />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 13 }} />
        <Bar dataKey="Pledged" fill="var(--info)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        <Bar dataKey="Collected" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function PipelineDonut({ slices }: { slices: { status: string; label: string; tone: LookupTone; count: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <PieChart>
        <Pie data={slices} dataKey="count" nameKey="label" innerRadius={58} outerRadius={86} paddingAngle={2} stroke="var(--surface)">
          {slices.map((slice) => (
            <Cell key={slice.status} fill={TONE_COLORS[slice.tone]} />
          ))}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} />
      </PieChart>
    </ResponsiveContainer>
  );
}
