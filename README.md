# ai-governance

A lean macOS network interceptor. Captures decrypted HTTP/HTTPS request bodies from every proxy-aware app on the system (Chrome, Safari, Electron apps like Claude Desktop and Cursor, most CLIs) and displays them in a minimal Electron UI.

Built as a proof-of-work — no styling, minimal UI, in-memory storage only. Everything needed to prove the interception pipeline, nothing more.

## What it does

- Runs a local HTTP(S) MITM proxy on `127.0.0.1:8080`
- Generates a root CA the first time you click **Start**, installs it in the macOS login keychain
- Flips the macOS system proxy (`networksetup -setwebproxy` / `-setsecurewebproxy`) so proxy-aware apps route through it
- Sets `HTTPS_PROXY` / `HTTP_PROXY` / `NODE_EXTRA_CA_CERTS` via `launchctl setenv` so GUI apps using Node's `fetch` (Claude Desktop, Cursor, etc.) also route through it
- Disables Chrome's QUIC / Encrypted ClientHello / post-quantum key agreement via `defaults write` so HTTPS-over-TCP isn't bypassed
- Shows a live list of captured requests with full headers and decrypted bodies
- Exports the captured requests as JSON

All of this reverts cleanly when you click **Stop** (or quit the app).

## Stack

- **Electron 33** main process — UI, system integration, IPC orchestration
- **System Node (via NVM)** sidecar — runs [mockttp](https://github.com/httptoolkit/mockttp) v4 as the actual proxy
- **React 18** renderer — list + detail view
- **TypeScript** throughout
- **Vite** for the renderer dev server

### Why a sidecar?

Electron's bundled Node is patched to use BoringSSL instead of OpenSSL. Mockttp's upstream TLS passthrough calls OpenSSL-specific options that BoringSSL rejects with `error:1000009e:SSL routines:OPENSSL_internal:INVALID_COMMAND`. Running mockttp in a separate process launched with system Node (real OpenSSL) sidesteps the issue entirely. The Electron main process talks to the sidecar over stdin/stdout with line-delimited JSON.

## How it works end-to-end

```
┌─ Electron main ────────────┐       ┌─ system Node sidecar ──────┐
│  UI, IPC, keychain trust,  │ JSON  │  mockttp HTTPS proxy :8080 │
│  networksetup, launchctl   │──────▶│  per-host leaf cert gen    │
│                            │◀──────│  captured requests stream  │
└────────────────────────────┘       └──────────────┬─────────────┘
              ▲                                     │ upstream
              │ IPC                                 ▼
┌─ Renderer ──┴──────────────┐              ┌──────────────┐
│  Start / Stop / Export     │              │ real internet │
│  request list + body view  │              └──────────────┘
└────────────────────────────┘
```

1. You click **Start**.
2. Main spawns the sidecar with `node --max-http-header-size=262144 electron/sidecar.mjs`.
3. Sidecar generates a root CA (or loads the existing one from `app.userData/ca/`).
4. Sidecar starts mockttp on port 8080 with that CA, prints `{"type":"started",certPath,...}` on stdout.
5. Main installs the CA into the macOS login keychain (`security add-trusted-cert -r trustRoot`).
6. Main flips `networksetup -setwebproxy` and `-setsecurewebproxy` on the active network service.
7. Main runs `launchctl setenv HTTPS_PROXY ... NODE_EXTRA_CA_CERTS ...` so GUI apps launched afterwards inherit the right env.
8. Main disables Chrome QUIC/ECH/PQ via `defaults write`.
9. Any HTTPS request from a proxy-aware app now:
   - Connects to `127.0.0.1:8080`
   - Sends `CONNECT host:443`
   - Negotiates TLS with a leaf cert mockttp mints on the fly (signed by our CA, which the OS trusts)
   - Sends plaintext HTTP through the tunnel
   - Mockttp fires a `request` event → sidecar serializes it to stdout JSON → main forwards to renderer via IPC → renderer appends to the list
   - Mockttp passes the request through to the real server and streams the response back
10. You click **Stop** → sidecar quits, system proxy cleared, launchctl env unset.

## Running it

Requires macOS, Node 20+ on `$PATH` (the sidecar shells out to `node`).

```bash
npm install
npm run electron:dev
```

Click **Start**. First run installs the CA into login keychain (may show a Touch ID / password prompt for the trust flag). Open Chrome and visit any HTTPS site — requests appear in the list immediately.

## What gets captured

Works:
- Chrome, Safari, Arc, Brave (with the QUIC/ECH/PQ disables applied)
- Electron apps that use Chromium's network stack (most web parts of Claude Desktop, Cursor, VS Code extensions that use `fetch`)
- Electron apps that use Node's `fetch`/`https` for main-process API calls — **if launched after Start** so they inherit the launchctl env vars (this is how Claude Desktop's actual message POSTs get captured)
- curl, Node scripts, Python `requests`, anything that honors `HTTPS_PROXY`

Does not work (by design / by physics):
- **Cert-pinned apps** — apps that compare the server cert against a hardcoded hash and refuse our MITM cert. Common on banking apps, Signal, WhatsApp, some API clients. No general workaround without patching the app binary or using Frida with SIP disabled.
- **E2E-encrypted apps** — WhatsApp, Signal, iMessage. Even if you defeat pinning, the payloads inside TLS are encrypted again with Noise / Signal protocol. Keys live inside the app's memory.
- **HTTP/3-only endpoints with no TCP fallback** — QUIC rides UDP and bypasses HTTP proxies entirely. We force TCP fallback in Chrome via policy; works for most sites but a truly HTTP/3-only service is invisible. `pfctl` drop of UDP 443 is an option but not implemented.
- **Apps with their own CA bundle** — some Go/Rust binaries ship a baked-in cert list and ignore the OS keychain. Could be overridden with `SSL_CERT_FILE` env if you know the binary.
- **WebSocket frames** — we capture the HTTP upgrade request; the binary/text frames that follow are not decoded.
- **Raw TCP / UDP** — games, VoIP, DNS. Not HTTP, not in scope.

## The reality check — interception vs decryption

| Question | Answer |
|---|---|
| Can we see the bytes that leave the laptop? | **Yes, always.** That's what `tcpdump` does. |
| Can we read the bytes? | **Only if we have the keys.** |

TLS gives us *one* layer of keys, and a user-installed CA lets us mint the keys the client trusts. That's enough for any app where the server is the intended reader — REST APIs, web traffic, LLM clients. It is not enough for apps that encrypt a second time inside TLS so the server can't read the content either (E2E messengers).

This tool is a *decryptor for HTTP traffic*, not a pure packet capture. It will always have this shape of blind spot. Packet-capture tools (Wireshark) see more traffic but read less of it. The two approaches are complementary, not competitive.

## Project layout

```
electron/
  main.ts         # app lifecycle, window, IPC handlers
  preload.ts      # contextBridge exposing ipc to renderer
  proxy.ts        # ProxyController — spawns and drives the sidecar
  sidecar.mjs     # runs in system Node; mockttp proxy; stdio JSON protocol
  cert.ts         # installs the CA into login keychain
  system.ts       # networksetup + launchctl + Chrome defaults
src/
  main.tsx        # React entry
  App.tsx         # Start/Stop/Clear/Export + request list + detail view
  types.ts        # shared types + window.api shim
index.html
package.json
tsconfig.json, tsconfig.electron.json, vite.config.ts
```

Three tsconfigs intentionally:
- `tsconfig.json` — renderer (React, DOM, ESM, no emit, Vite handles bundling)
- `tsconfig.electron.json` — main process (CommonJS, Node types, emits to `dist-electron/`)
- The sidecar (`electron/sidecar.mjs`) is raw ESM, deliberately uncompiled — it runs under system Node

## Known gotchas encountered and fixed

Documented here so nobody repeats the loop:

1. **`sudo-prompt` ships an x86 helper** that fails on Apple Silicon with "Bad CPU type in executable". Replaced with `osascript ... with administrator privileges` (initially, then dropped entirely — see next).
2. **System keychain trust install** via osascript fails with `SecTrustSettingsSetTrustSettings: authorization denied since no user interaction was possible` because the inner `security` command tries to show its own GUI auth dialog and can't reach the WindowServer from the subprocess. Switched to login keychain (`-k ~/Library/Keychains/login.keychain-db`) which doesn't require admin and Chrome/Safari still honor.
3. **`OPENSSL_internal:INVALID_COMMAND`** — Electron's BoringSSL rejects OpenSSL-only TLS options mockttp passes to upstream connections. Moved mockttp to a system-Node sidecar. This was the single hardest bug.
4. **Mockttp v4 is ESM-only** — Electron main is CJS; can't require it. Solved by the sidecar which runs ESM natively.
5. **`431 Request Header Fields Too Large`** on ChatGPT — Node's default 16KB header limit chokes on ~7KB cookie headers plus everything else. Spawned sidecar with `--max-http-header-size=262144`.
6. **Claude Desktop traffic missing** even with proxy running — Claude's Electron main process uses Node `fetch` which ignores `networksetup` and reads `HTTPS_PROXY` env + Node's own CA bundle. Added `launchctl setenv HTTPS_PROXY / NODE_EXTRA_CA_CERTS` on Start. User must relaunch affected apps after clicking Start so they inherit the new env.
7. **`beforeRequest` callback consumes the body stream** and breaks mockttp's pass-through, returning 500 to the client. Switched to `server.on("request", ...)` which fires after mockttp has buffered the body.
8. **Chrome bypasses** — QUIC (UDP 443), ECH (encrypted SNI), post-quantum key agreement all defeat MITM. Disabled all three via `defaults write com.google.Chrome {QuicAllowed,EncryptedClientHelloEnabled,PostQuantumKeyAgreementEnabled} -bool false`. Chrome must be fully quit and relaunched for these to take effect.

## License

No license specified. Personal POC.
