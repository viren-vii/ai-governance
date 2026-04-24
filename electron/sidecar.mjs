// Runs in SYSTEM node (real OpenSSL), not Electron's BoringSSL node.
// Protocol: stdin = one JSON command per line; stdout = one JSON event per line.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as readline from "node:readline";
import * as mockttp from "mockttp";

function send(event) {
  process.stdout.write(JSON.stringify(event) + "\n");
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureCA(caDir) {
  await fs.mkdir(caDir, { recursive: true });
  const certPath = path.join(caDir, "ca.pem");
  const keyPath = path.join(caDir, "ca.key");
  if (!(await exists(certPath)) || !(await exists(keyPath))) {
    const { cert, key } = await mockttp.generateCACertificate({
      bits: 2048,
      subject: { commonName: "AI Governance Local Root" },
    });
    await fs.writeFile(certPath, cert);
    await fs.writeFile(keyPath, key);
  }
  return { certPath, keyPath };
}

let server = null;

async function start({ port, caDir }) {
  if (server) return;
  const { certPath, keyPath } = await ensureCA(caDir);
  const cert = await fs.readFile(certPath, "utf8");
  const key = await fs.readFile(keyPath, "utf8");

  server = mockttp.getLocal({ https: { cert, key } });
  await server
    .forAnyRequest()
    .thenPassThrough({ ignoreHostHttpsErrors: true });

  server.on("request", async (req) => {
    try {
      const bodyText = await req.body.getText();
      const u = new URL(req.url);
      send({
        type: "request",
        req: {
          id: req.id,
          ts: Date.now(),
          method: req.method,
          url: req.url,
          host: u.host,
          path: u.pathname + u.search,
          headers: req.headers,
          body: bodyText ?? "",
        },
      });
    } catch (e) {
      send({ type: "warn", msg: String(e?.message ?? e) });
    }
  });

  await server.start(port);
  send({ type: "started", port: server.port, certPath, keyPath });
}

async function stop() {
  if (!server) return;
  await server.stop();
  server = null;
  send({ type: "stopped" });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch {
    return;
  }
  try {
    if (cmd.cmd === "start") await start(cmd);
    else if (cmd.cmd === "stop") await stop();
    else if (cmd.cmd === "quit") {
      await stop();
      process.exit(0);
    }
  } catch (e) {
    send({ type: "error", msg: String(e?.message ?? e) });
  }
});

process.on("uncaughtException", (e) => {
  send({ type: "error", msg: String(e?.message ?? e) });
});
