import { app } from "electron";
import * as fs from "fs/promises";
import * as path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const pexec = promisify(exec);

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function trustCAIfNeeded(certPath: string): Promise<void> {
  const trustedMarker = path.join(
    app.getPath("userData"),
    "ca",
    ".trusted"
  );
  if (await exists(trustedMarker)) return;

  const loginKeychain = path.join(
    process.env.HOME || "",
    "Library/Keychains/login.keychain-db"
  );
  await pexec(
    `security add-trusted-cert -r trustRoot -k "${loginKeychain}" "${certPath}"`
  );
  await fs.writeFile(trustedMarker, new Date().toISOString());
}
