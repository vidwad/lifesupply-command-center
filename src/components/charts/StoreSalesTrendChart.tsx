"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { formatCurrency } from "@/lib/format";

type Point = { date: string; sales: number; orders: number };

type Props = { data: Point[] };

const compactCurrency = (n: number) => {
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(0)}k`;
  return `$${n}`;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05" to "Dec 5", without a Date, so server and browser agree. */
const shortDay = (date: string) => {
  const [, month, day] = date.split("-");
  return `${MONTHS[Number(month) - 1] ?? ""} ${Number(day)}`;
};

/** Daily store sales for the Executive Summary: one series, the accent colour. */
export function StoreSalesTrendChart({ data }: Props) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
        <defs>
          <linearGradient id="storeSalesGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--brand))" stopOpacity={0.3} />
            <stop offset="100%" stopColor="hsl(var(--brand))" stopOpacity={0.03} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={shortDay}
          interval={Math.max(0, Math.floor(data.length / 7) - 1)}
          tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          tickFormatter={compactCurrency}
          tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
          tickLine={false}
          axisLine={false}
          width={48}
        />
        <Tooltip
          formatter={(value, _name, item) => [
            `${formatCurrency(Number(value))} · ${(item.payload as Point).orders} orders`,
            "Sales",
          ]}
          labelFormatter={(label) => shortDay(String(label))}
          contentStyle={{
            background: "hsl(var(--popover))",
            border: "1px solid hsl(var(--border))",
            borderRadius: "var(--radius)",
            fontSize: 12,
          }}
        />
        <Area
          type="monotone"
          dataKey="sales"
          name="Sales"
          stroke="hsl(var(--brand))"
          strokeWidth={2}
          fill="url(#storeSalesGrad)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
