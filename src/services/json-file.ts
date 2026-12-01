import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function readJsonFile(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export async function writeJsonFile(file: string, value: unknown, spaces?: number): Promise<void> {
  const stage = join(dirname(file), ".backup-setting-" + randomUUID());
  try {
    await writeFile(stage, JSON.stringify(value, null, spaces), { flag: "wx", mode: 0o600 });
    await rename(stage, file);
  } finally {
    await rm(stage, { force: true });
  }
}
