export function log(level: "info" | "error", event: string, fields: Record<string, unknown> = {}): void {
  const entry = JSON.stringify({ ...fields, time: new Date().toISOString(), level, event });
  if (level === "error") console.error(entry);
  else console.log(entry);
}
