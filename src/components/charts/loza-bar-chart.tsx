import { BarChart, type BarChartProps, type BarRadius } from "@/components/charts/BarChart";

export type LozaBarChartProps = Omit<BarChartProps, "radius">;

const LOZA_BAR_RADIUS: BarRadius = [4, 4, 0, 0];

export function LozaBarChart(props: LozaBarChartProps) {
  return <BarChart {...props} radius={LOZA_BAR_RADIUS} />;
}
