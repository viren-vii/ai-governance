import { app, BrowserWindow, ipcMain } from "electron";
import * as path from "path";
import { ProxyController } from "./proxy";
import { trustCAIfNeeded } from "./cert";
import {
  enableSystemProxy,
  disableSystemProxy,
  disableChromeQuic,
  setLaunchdEnv,
  unsetLaunchdEnv,
} from "./system";

let win: BrowserWindow | null = null;
const controller = new ProxyController();
let domainFilters: string[] = [];

function matchesDomainFilter(host: string, filters: string[]): boolean {
  if (filters.length === 0) return true; // empty = intercept all
  const lHost = host.toLowerCase().split(':')[0];
  return filters.some((f) => {
    const lf = f.toLowerCase();
    if (lf.startsWith('*.')) {
      const suffix = lf.slice(1); // '.example.com'
      return lHost === lf.slice(2) || lHost.endsWith(suffix);
    }
    return lHost === lf;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
  if (process.env.NODE_ENV !== "production") {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  controller.on("request", (req) => {
    if (!matchesDomainFilter(req.host, domainFilters)) return;
    win?.webContents.send("proxy:request", req);
  });
}

app.whenReady().then(createWindow);

app.on("window-all-closed", async () => {
  await shutdown();
  app.quit();
});

async function shutdown() {
  try {
    await controller.stop();
  } catch {}
  try {
    await disableSystemProxy();
  } catch {}
  try {
    await unsetLaunchdEnv();
  } catch {}
}

app.on("before-quit", shutdown);

ipcMain.handle("proxy:start", async () => {
  const { certPath } = await controller.start();
  await trustCAIfNeeded(certPath);
  await enableSystemProxy(controller.port);
  await setLaunchdEnv(controller.port, certPath);
  await disableChromeQuic();
  return { port: controller.port, certPath };
});

ipcMain.handle("proxy:stop", async () => {
  await controller.stop();
  await disableSystemProxy();
  await unsetLaunchdEnv();
  return { ok: true };
});

ipcMain.handle("proxy:status", async () => ({
  running: controller.running,
  port: controller.port,
}));

ipcMain.handle("proxy:setDomains", (_event, domains: string[]) => {
  domainFilters = domains;
});
