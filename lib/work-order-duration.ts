import { formatLisbonDateTimeInput, parseLisbonDateTimeInput } from "@/lib/lisbon-time";

export function workOrderDuration(start: string, end: string) {
  const started = parseLisbonDateTimeInput(start), closed = parseLisbonDateTimeInput(end);
  if (!started || !closed || formatLisbonDateTimeInput(started) !== start.slice(0, 16) || formatLisbonDateTimeInput(closed) !== end.slice(0, 16) || closed < started) return null;
  const minutes = Math.floor((closed.getTime() - started.getTime()) / 60000);
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}
