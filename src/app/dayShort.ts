// "monday" / "Monday" -> "Mon". Used for the day tabs and the week grid rows.
export function dayShort(day: string): string {
  const d = day.trim();
  return d.charAt(0).toUpperCase() + d.slice(1, 3).toLowerCase();
}
