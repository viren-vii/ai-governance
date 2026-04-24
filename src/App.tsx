import React, { useEffect, useState } from "react";
import type { CapturedRequest } from "./types";

const MAX = 500;

export function App() {
  const [running, setRunning] = useState(false);
  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    window.api.status().then((s) => setRunning(s.running));
    const off = window.api.onRequest((req) => {
      setRequests((prev) => {
        const next = [req, ...prev];
        if (next.length > MAX) next.length = MAX;
        return next;
      });
    });
    return off;
  }, []);

  const onStart = async () => {
    setErr(null);
    try {
      await window.api.start();
      setRunning(true);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  };

  const onStop = async () => {
    try {
      await window.api.stop();
      setRunning(false);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  };

  const selected = requests.find((r) => r.id === selectedId) || null;

  return (
    <div style={S.root}>
      <div style={S.bar}>
        <button onClick={onStart} disabled={running}>Start</button>
        <button onClick={onStop} disabled={!running}>Stop</button>
        <button onClick={() => setRequests([])}>Clear</button>
        <span style={{ marginLeft: 12, color: running ? "#0a0" : "#888" }}>
          {running ? "● running" : "○ stopped"}
        </span>
        <span style={{ marginLeft: 12, color: "#888" }}>
          {requests.length} requests
        </span>
        {err && <span style={{ marginLeft: 12, color: "#c00" }}>{err}</span>}
        <span style={{ flex: 1 }} />
        <button
          onClick={() => exportRequests(requests)}
          disabled={requests.length === 0}
        >
          Export
        </button>
      </div>
      <div style={S.body}>
        <div style={S.list}>
          {requests.map((r) => (
            <div
              key={r.id}
              onClick={() => setSelectedId(r.id)}
              style={{
                ...S.row,
                background: r.id === selectedId ? "#eef" : undefined,
              }}
            >
              <span style={S.method}>{r.method}</span>
              <span style={S.host}>{r.host}</span>
              <span style={S.path}>{r.path}</span>
            </div>
          ))}
        </div>
        <div style={S.detail}>
          {selected ? <Detail req={selected} /> : <Empty />}
        </div>
      </div>
    </div>
  );
}

function exportRequests(requests: CapturedRequest[]) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const blob = new Blob([JSON.stringify(requests, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `requests-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Empty() {
  return (
    <div style={{ padding: 16, color: "#888" }}>
      Select a request to view headers and body.
    </div>
  );
}

function Detail({ req }: { req: CapturedRequest }) {
  let body = req.body;
  try {
    body = JSON.stringify(JSON.parse(req.body), null, 2);
  } catch {}
  return (
    <div style={{ padding: 12, overflow: "auto", height: "100%" }}>
      <div style={{ fontWeight: 600 }}>
        {req.method} {req.url}
      </div>
      <h4>Headers</h4>
      <pre style={S.pre}>{JSON.stringify(req.headers, null, 2)}</pre>
      <h4>Body</h4>
      <pre style={S.pre}>{body || "(empty)"}</pre>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  root: {
    display: "flex",
    flexDirection: "column",
    height: "100vh",
    fontFamily: "ui-monospace, monospace",
    fontSize: 12,
  },
  bar: {
    padding: 8,
    borderBottom: "1px solid #ddd",
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  body: { display: "flex", flex: 1, minHeight: 0 },
  list: {
    width: "45%",
    borderRight: "1px solid #ddd",
    overflow: "auto",
  },
  row: {
    padding: "4px 8px",
    borderBottom: "1px solid #f0f0f0",
    cursor: "pointer",
    display: "flex",
    gap: 8,
  },
  method: { width: 50, fontWeight: 600 },
  host: { width: 180, color: "#06c", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  path: { flex: 1, color: "#444", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  detail: { flex: 1, overflow: "hidden" },
  pre: {
    background: "#f6f6f6",
    padding: 8,
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
    maxHeight: "40vh",
    overflow: "auto",
  },
};
