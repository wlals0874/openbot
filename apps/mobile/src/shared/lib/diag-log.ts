/** biome-ignore-all lint/nursery/noUnsafeTypeAssertion: personal-build diagnostics reach Hermes, ErrorUtils, XHR and WebSocket internals that have no public types. */
/** biome-ignore-all lint/plugin: socket payloads are only sniffed for a kind name and never trusted. */
import { Directory, File, Paths } from "expo-file-system";
import { AccessibilityInfo, Appearance, AppState, Dimensions, Keyboard, Linking } from "react-native";

// Local diagnostics for a personal build. Release builds keep console output only when the
// native log threshold is lowered (plugins/with-diag-logging), then idevicesyslog shows it.
const TAG = "OBDIAG";
let installed = false;

const toText = (value: unknown) => {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

// Running counters for chat-open measurement (personal build). Read as deltas around one event.
export const diagCounts: Record<string, number> = {};
export function diagCount(key: string, amount = 1) {
  diagCounts[key] = (diagCounts[key] ?? 0) + amount;
}

export function diag(event: string, data?: unknown) {
  const now = Date.now();
  const line = `${TAG} ${now} ${event}${data === undefined ? "" : ` ${toText(data)}`}`;
  console.log(line);
  queueFileLine(now, line);
}

// File copy of the same lines in Documents/diag, so logs survive time away from the Mac.
// Pull with: xcrun devicectl device copy from --domain-type appDataContainer --source Documents/diag
const FILE_FLUSH_MS = 2000;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let fileLines: string[] = [];
let fileTimer: ReturnType<typeof setTimeout> | null = null;
let fileBroken = false;

const pad = (value: number, size = 2) => String(value).padStart(size, "0");
// Same prefix as idevicesyslog lines, so the existing grep and sed work on both.
const stamp = (ms: number) => {
  const d = new Date(ms);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}000`;
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, " ")} ${time} OpenBot(file)`;
};

function queueFileLine(ms: number, line: string) {
  const stamped = `${stamp(ms)} ${line}\n`;
  queueUpload(stamped);
  if (fileBroken) return;
  fileLines.push(stamped);
  if (!fileTimer) fileTimer = setTimeout(flushDiagFile, FILE_FLUSH_MS);
}

export function flushDiagFile() {
  if (fileTimer) clearTimeout(fileTimer);
  fileTimer = null;
  if (fileBroken || fileLines.length === 0) return;
  const text = fileLines.join("");
  fileLines = [];
  try {
    const dir = new Directory(Paths.document, "diag");
    if (!dir.exists) dir.create({ intermediates: true });
    let file = new File(dir, "obdiag.log");
    if (file.exists && (file.size ?? 0) > FILE_MAX_BYTES) {
      const old = new File(dir, "obdiag.old.log");
      if (old.exists) old.delete();
      file.moveSync(old);
      file = new File(dir, "obdiag.log");
    }
    if (!file.exists) file.create();
    file.writeSync(text, { append: true });
  } catch (error) {
    fileBroken = true;
    console.log(`${TAG} ${Date.now()} diag.file.error ${toText(error)}`);
  }
}

// Upload of the same lines to the diagnostics receiver, so logs reach the server without the Mac.
// Off unless the build sets EXPO_PUBLIC_OBDIAG_URL and EXPO_PUBLIC_OBDIAG_TOKEN. A failed batch goes
// back to the front of the buffer, and the buffer keeps only the newest lines while offline.
const UPLOAD_URL = process.env.EXPO_PUBLIC_OBDIAG_URL;
const UPLOAD_TOKEN = process.env.EXPO_PUBLIC_OBDIAG_TOKEN;
const UPLOAD_EVERY_MS = 10000;
const UPLOAD_RETRY_MAX_MS = 5 * 60 * 1000;
const UPLOAD_MAX_LINES = 20000;
const UPLOAD_BATCH_CHARS = 1024 * 1024;
let uploadLines: string[] = [];
let uploadTimer: ReturnType<typeof setTimeout> | null = null;
let uploading = false;
let uploadDelay = UPLOAD_EVERY_MS;

function queueUpload(line: string) {
  if (!UPLOAD_URL || !UPLOAD_TOKEN) return;
  uploadLines.push(line);
  if (uploadLines.length > UPLOAD_MAX_LINES) uploadLines = uploadLines.slice(-UPLOAD_MAX_LINES);
  if (!uploadTimer && !uploading) uploadTimer = setTimeout(uploadDiag, uploadDelay);
}

export function uploadDiag() {
  if (uploadTimer) clearTimeout(uploadTimer);
  uploadTimer = null;
  if (!UPLOAD_URL || !UPLOAD_TOKEN || uploading || uploadLines.length === 0) return;
  let size = 0;
  let count = 0;
  while (
    count < uploadLines.length &&
    (count === 0 || size + (uploadLines[count]?.length ?? 0) <= UPLOAD_BATCH_CHARS)
  ) {
    size += uploadLines[count]?.length ?? 0;
    count++;
  }
  const batch = uploadLines.slice(0, count);
  uploadLines = uploadLines.slice(count);
  uploading = true;
  const settle = (sent: boolean) => {
    uploading = false;
    if (sent) uploadDelay = UPLOAD_EVERY_MS;
    else {
      uploadLines = [...batch, ...uploadLines].slice(-UPLOAD_MAX_LINES);
      uploadDelay = Math.min(uploadDelay * 2, UPLOAD_RETRY_MAX_MS);
    }
    if (uploadLines.length > 0 && !uploadTimer) uploadTimer = setTimeout(uploadDiag, uploadDelay);
  };
  fetch(UPLOAD_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${UPLOAD_TOKEN}`, "Content-Type": "text/plain", "X-Obdiag-Device": "iphone" },
    body: batch.join(""),
  }).then(
    (response) => settle(response.ok),
    () => settle(false),
  );
}

export function installDiagLog() {
  if (installed) return;
  installed = true;
  // The native log bridge is not ready while the bundle loads, so wait a moment.
  setTimeout(() => diag("app.start", { window: Dimensions.get("window"), appState: AppState.currentState }), 1500);

  const errorUtils = (
    globalThis as {
      ErrorUtils?: {
        getGlobalHandler(): (e: unknown, fatal?: boolean) => void;
        setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void;
      };
    }
  ).ErrorUtils;
  if (errorUtils) {
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error, fatal) => {
      diag(fatal ? "js.fatal" : "js.error", error);
      previous(error, fatal);
    });
  }
  const hermes = (globalThis as { HermesInternal?: { enablePromiseRejectionTracker?(options: object): void } })
    .HermesInternal;
  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (id: number, error: unknown) => diag("promise.unhandled", { id, error: toText(error) }),
    onHandled: (id: number) => diag("promise.handled-late", { id }),
  });

  AppState.addEventListener("change", (state) => {
    diag("appstate", state);
    if (state !== "active") {
      flushDiagFile();
      uploadDiag();
    }
  });
  AppState.addEventListener("memoryWarning", () => diag("memory.warning"));
  Dimensions.addEventListener("change", () => diag("dimensions", Dimensions.get("window")));
  for (const name of [
    "keyboardWillShow",
    "keyboardDidShow",
    "keyboardWillHide",
    "keyboardDidHide",
    "keyboardWillChangeFrame",
  ] as const) {
    Keyboard.addListener(name, (event) =>
      diag(`kb.${name.slice(8)}`, {
        h: event?.endCoordinates?.height,
        y: event?.endCoordinates?.screenY,
        ms: event?.duration,
      }),
    );
  }
  installNetworkDiag();
  installStallDiag();
  installMemoryDiag();
  installSystemDiag();
}

// Network: every XMLHttpRequest (fetch uses it) and WebSocket. URLs drop the query, bodies are never logged.
const cleanUrl = (url: unknown) => (String(url ?? "").split("?")[0] ?? "").slice(0, 200);
const messageKind = (data: unknown) => {
  if (typeof data !== "string") return { bytes: (data as ArrayBuffer)?.byteLength ?? null };
  let kind: unknown;
  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    kind = parsed.type ?? parsed.event ?? parsed.method ?? parsed.kind ?? parsed.op;
  } catch {}
  return { bytes: data.length, kind: typeof kind === "string" ? kind.slice(0, 60) : undefined };
};

function installNetworkDiag() {
  const xhr = globalThis.XMLHttpRequest?.prototype as
    | (XMLHttpRequest & { __diag?: { method: string; url: string; started: number } })
    | undefined;
  if (xhr) {
    const open = xhr.open;
    const send = xhr.send;
    xhr.open = function (this: typeof xhr, method: string, url: string | URL, ...rest: unknown[]) {
      this.__diag = { method, url: cleanUrl(url), started: 0 };
      return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof xhr.open;
    xhr.send = function (this: typeof xhr, body?: Document | XMLHttpRequestBodyInit | null) {
      const info = this.__diag;
      // The upload itself is not logged, or every batch would queue the next one.
      if (info && !(UPLOAD_URL && info.url === cleanUrl(UPLOAD_URL))) {
        info.started = Date.now();
        this.addEventListener("loadend", () =>
          diag("net.http", { m: info.method, url: info.url, status: this.status, ms: Date.now() - info.started }),
        );
        this.addEventListener("error", () => diag("net.http.error", { m: info.method, url: info.url }));
        this.addEventListener("timeout", () => diag("net.http.timeout", { m: info.method, url: info.url }));
      }
      return send.call(this, body);
    };
  }

  const NativeSocket = globalThis.WebSocket;
  if (NativeSocket) {
    let nextId = 1;
    class DiagSocket extends NativeSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        const url = args[0];
        const id = nextId++;
        const target = cleanUrl(url);
        const opened = Date.now();
        let received = 0;
        let sent = 0;
        diag("ws.connect", { id, url: target });
        this.addEventListener("open", () => diag("ws.open", { id, ms: Date.now() - opened }));
        this.addEventListener("error", (event) =>
          diag("ws.error", { id, message: (event as { message?: string }).message }),
        );
        this.addEventListener("close", (event) =>
          diag("ws.close", {
            id,
            code: event.code,
            reason: event.reason,
            received,
            sent,
            aliveMs: Date.now() - opened,
          }),
        );
        this.addEventListener("message", (event) => {
          received++;
          diag("ws.in", { id, ...messageKind(event.data) });
        });
        const originalSend = this.send.bind(this);
        this.send = (data) => {
          sent++;
          diag("ws.out", { id, ...messageKind(data) });
          originalSend(data);
        };
      }
    }
    globalThis.WebSocket = DiagSocket as typeof WebSocket;
  }
}

// JS thread stalls: a frame that arrives more than 80ms late means the JS thread was busy.
function installStallDiag() {
  let last = Date.now();
  const frame = () => {
    const now = Date.now();
    if (now - last > 80 && AppState.currentState === "active") diag("js.stall", { ms: now - last });
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Hermes heap every 30 seconds while active.
function installMemoryDiag() {
  const hermes = (globalThis as { HermesInternal?: { getInstrumentedStats?(): Record<string, number> } })
    .HermesInternal;
  setInterval(() => {
    if (AppState.currentState !== "active") return;
    const stats = hermes?.getInstrumentedStats?.();
    if (!stats) return;
    diag("mem", {
      heapMB: Math.round((stats.js_heapSize ?? 0) / 1048576),
      allocMB: Math.round((stats.js_allocatedBytes ?? 0) / 1048576),
      gcs: stats.js_numGCs,
      gcMs: Math.round(stats.js_gcTime ?? 0),
    });
  }, 30000);
}

function installSystemDiag() {
  Appearance.addChangeListener(({ colorScheme }) => diag("appearance", colorScheme));
  Linking.addEventListener("url", ({ url }) => diag("link", cleanUrl(url)));
  AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => diag("a11y.reduceMotion", on));
  AccessibilityInfo.addEventListener("screenReaderChanged", (on) => diag("a11y.screenReader", on));
  void Linking.getInitialURL().then((url) => url && diag("link.initial", cleanUrl(url)));
}

installDiagLog();
// Shared packages (team-client) reach diag through this hook without importing the app.
(globalThis as { __obdiag?: typeof diag }).__obdiag = diag;
