import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("api", {
  start: () => ipcRenderer.invoke("proxy:start"),
  stop: () => ipcRenderer.invoke("proxy:stop"),
  status: () => ipcRenderer.invoke("proxy:status"),
  onRequest: (cb: (req: unknown) => void) => {
    const listener = (_: unknown, req: unknown) => cb(req);
    ipcRenderer.on("proxy:request", listener);
    return () => ipcRenderer.removeListener("proxy:request", listener);
  },
  setDomains: (domains: string[]) => ipcRenderer.invoke("proxy:setDomains", domains),
});
