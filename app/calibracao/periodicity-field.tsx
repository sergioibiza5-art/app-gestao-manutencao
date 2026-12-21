import { inputClass } from "@/app/components/ui";
import { calibrationPeriodicities } from "@/lib/calibration-description";

export function CalibrationPeriodicityField({ value }: { value?: string | null }) {
  const options = value && !calibrationPeriodicities.includes(value) ? [...calibrationPeriodicities, value] : calibrationPeriodicities;
  return <label className="grid gap-1 text-sm"><span>Periodicidade</span><select name="periodicity" aria-label="Periodicidade" defaultValue={value || ""} className={inputClass}><option value="">Por definir</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select></label>;
}
