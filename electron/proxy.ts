import { app } from "electron";
import { spawn, ChildProcess } from "child_process";
import { EventEmitter } from "events";
import * as path from "path";
import * as readline from "readline";

export interface CapturedRequest {
  id: string;
  ts: number;
  method: string;
  url: string;
  host: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface StartedEvent {
  certPath: string;
  keyPath: string;
  port: number;
}

export class ProxyController extends EventEmitter {
  private child: ChildProcess | null = null;
  public port = 8080;
  public certPath: string | null = null;

  get running(): boolean {
    return this.child !== null && this.certPath !== null;
  }

  private sidecarPath(): string {
    // In dev: electron/sidecar.mjs (cwd = project root).
    // In prod (packaged): resources/app/electron/sidecar.mjs — adjust when packaging.
    return path.resolve(app.getAppPath(), "electron/sidecar.mjs");
  }

  private caDir(): string {
    return path.join(app.getPath("userData"), "ca");
  }

  async start(): Promise<StartedEvent> {
    if (this.child) {
      if (!this.certPath) throw new Error("sidecar starting");
      return {
        certPath: this.certPath,
        keyPath: "",
        port: this.port,
      };
    }

    const nodeBin = process.env.NODE_BINARY || "node";
    const spawned = spawn(
      nodeBin,
      ["--max-http-header-size=262144", this.sidecarPath()],
      {
        cwd: app.getAppPath(),
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env },
      }
    );
    this.child = spawned;
    spawned.on("error", (e) => {
      process.stderr.write(`[sidecar spawn error] ${e.message}\n`);
      this.emit("_event", {
        type: "error",
        msg: `failed to spawn node: ${e.message}`,
      });
    });

    const rl = readline.createInterface({ input: spawned.stdout! });
    rl.on("line", (line) => this.handleEvent(line));
    spawned.stderr!.on("data", (d) => {
      process.stderr.write(`[sidecar] ${d}`);
    });
    spawned.on("exit", (code) => {
      this.child = null;
      this.certPath = null;
      this.emit("exit", code);
    });

    const started = new Promise<StartedEvent>((resolve, reject) => {
      const onEvent = (ev: any) => {
        if (ev.type === "started") {
          this.off("_event", onEvent);
          this.certPath = ev.certPath;
          this.port = ev.port;
          resolve({ certPath: ev.certPath, keyPath: ev.keyPath, port: ev.port });
        } else if (ev.type === "error") {
          this.off("_event", onEvent);
          reject(new Error(ev.msg));
        }
      };
      this.on("_event", onEvent);
      setTimeout(() => {
        this.off("_event", onEvent);
        reject(new Error("sidecar start timeout"));
      }, 15000);
    });

    this.send({ cmd: "start", port: this.port, caDir: this.caDir() });
    return started;
  }

  async stop(): Promise<void> {
    if (!this.child) return;
    const child = this.child;
    this.send({ cmd: "quit" });
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
    this.child = null;
    this.certPath = null;
  }

  private send(cmd: object) {
    if (!this.child?.stdin) return;
    this.child.stdin.write(JSON.stringify(cmd) + "\n");
  }

  private handleEvent(line: string) {
    if (!line.trim()) return;
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      process.stderr.write(`[sidecar non-json] ${line}\n`);
      return;
    }
    this.emit("_event", ev);
    if (ev.type === "request") this.emit("request", ev.req as CapturedRequest);
    else if (ev.type === "error") this.emit("error", new Error(ev.msg));
    else if (ev.type === "warn") process.stderr.write(`[sidecar warn] ${ev.msg}\n`);
  }
}
