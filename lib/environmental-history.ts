export type HistoryPoint = { timestamp: number; value: number | null };
export type HistorySeries = { type: string; label: string; unit: string; points: HistoryPoint[]; count: number; min: number; max: number };
export type EnvironmentalHistory = { series: HistorySeries[]; count: number; truncated: boolean; sampled: boolean };

// Keep both extremes of each bucket, so short excursions remain visible.
export function sampleHistory(points: HistoryPoint[], budget = 1200): HistoryPoint[] {
  if (points.length <= budget) return points;
  const result = [points[0]];
  const size = Math.ceil((points.length - 2) / Math.max(1, Math.floor((budget - 2) / 2)));
  for (let start = 1; start < points.length - 1; start += size) {
    const bucket = points.slice(start, Math.min(start + size, points.length - 1));
    const min = bucket.reduce((a, b) => Number(a.value) <= Number(b.value) ? a : b);
    const max = bucket.reduce((a, b) => Number(a.value) >= Number(b.value) ? a : b);
    result.push(...(min === max ? [min] : [min, max].sort((a, b) => a.timestamp - b.timestamp)));
  }
  result.push(points[points.length - 1]);
  return result;
}

