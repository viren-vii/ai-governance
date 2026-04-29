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

declare global {
  interface Window {
    api: {
      start: () => Promise<{ port: number; certPath: string }>;
      stop: () => Promise<{ ok: boolean }>;
      status: () => Promise<{ running: boolean; port: number }>;
      onRequest: (cb: (req: CapturedRequest) => void) => () => void;
      setDomains: (domains: string[]) => Promise<void>;
    };
  }
}
