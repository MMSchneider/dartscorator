import { closeSync, constants, ftruncateSync, openSync, writeFileSync } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";

export async function accessibleFile(path: string, mode = constants.R_OK): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

export async function readHostText(path: string): Promise<string> {
  if (!await accessibleFile(path)) return "";
  return readFile(path, "utf8").catch(() => "");
}

export function writeHostText(path: string, text: string): void {
  // The kiosk and update watchers watch the existing inode, including close-after-write events.
  const file = openSync(path, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    writeFileSync(file, text);
    ftruncateSync(file, Buffer.byteLength(text));
  } finally {
    closeSync(file);
  }
}
