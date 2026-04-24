import { exec } from "child_process";
import { promisify } from "util";

const pexec = promisify(exec);

async function activeNetworkService(): Promise<string | null> {
  try {
    const { stdout: routeOut } = await pexec("route get default");
    const ifMatch = routeOut.match(/interface:\s*(\S+)/);
    if (!ifMatch) return null;
    const iface = ifMatch[1];

    const { stdout: listOut } = await pexec(
      "networksetup -listnetworkserviceorder"
    );
    // Entries look like:
    // (1) Wi-Fi
    // (Hardware Port: Wi-Fi, Device: en0)
    const blocks = listOut.split(/\n\n+/);
    for (const block of blocks) {
      if (block.includes(`Device: ${iface}`)) {
        const nameMatch = block.match(/\(\d+\)\s+(.+)/);
        if (nameMatch) return nameMatch[1].trim();
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function enableSystemProxy(port: number): Promise<void> {
  const svc = await activeNetworkService();
  if (!svc) throw new Error("no active network service detected");
  const host = "127.0.0.1";
  await pexec(`networksetup -setwebproxy "${svc}" ${host} ${port}`);
  await pexec(`networksetup -setsecurewebproxy "${svc}" ${host} ${port}`);
  await pexec(`networksetup -setwebproxystate "${svc}" on`);
  await pexec(`networksetup -setsecurewebproxystate "${svc}" on`);
}

export async function disableSystemProxy(): Promise<void> {
  const svc = await activeNetworkService();
  if (!svc) return;
  try {
    await pexec(`networksetup -setwebproxystate "${svc}" off`);
    await pexec(`networksetup -setsecurewebproxystate "${svc}" off`);
  } catch {}
}

export async function setLaunchdEnv(
  port: number,
  certPath: string
): Promise<void> {
  const url = `http://127.0.0.1:${port}`;
  await pexec(`launchctl setenv HTTPS_PROXY "${url}"`);
  await pexec(`launchctl setenv HTTP_PROXY "${url}"`);
  await pexec(`launchctl setenv NODE_EXTRA_CA_CERTS "${certPath}"`);
}

export async function unsetLaunchdEnv(): Promise<void> {
  for (const k of ["HTTPS_PROXY", "HTTP_PROXY", "NODE_EXTRA_CA_CERTS"]) {
    try {
      await pexec(`launchctl unsetenv ${k}`);
    } catch {}
  }
}

export async function disableChromeQuic(): Promise<void> {
  const targets = [
    "com.google.Chrome",
    "com.brave.Browser",
    "com.microsoft.Edge",
  ];
  // QUIC/HTTP3 bypasses HTTP proxies entirely.
  // ECH encrypts SNI so MITM can't mint the right leaf cert.
  // Post-quantum KEM (X25519Kyber768) breaks handshakes with middleboxes.
  const flags: Array<[string, string]> = [
    ["QuicAllowed", "-bool false"],
    ["EncryptedClientHelloEnabled", "-bool false"],
    ["PostQuantumKeyAgreementEnabled", "-bool false"],
  ];
  for (const t of targets) {
    for (const [key, val] of flags) {
      try {
        await pexec(`defaults write ${t} ${key} ${val}`);
      } catch {}
    }
  }
}
