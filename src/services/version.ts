import { readFile } from "node:fs/promises";

export interface VersionResponse {
  version: string;
}

export async function readVersion(file: string): Promise<VersionResponse> {
  const contents = await readFile(file, "utf8").catch(() => "");
  const version = contents.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, "");
  return {
    version: /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? version : "unknown",
  };
}
