// Keeping pages up to date, and what happens when the connection drops for a moment (a restart, a weak network).
import { useEffect, useRef, useState } from "react";
import { data, isRouteErrorResponse, useRevalidator } from "react-router";

/** Reload at least this often even when nothing changed, so "waiting 5 min" style texts stay right. */
const FULL_REFRESH_MS = 120_000;

/**
 * New messages and replies show up without reloading the page. Asks /app/pulse every `ms` (only while the tab is
 * visible) and reloads the page's data when something changed. A failed check never breaks the page: it returns
 * true ("connection lost") after three in a row, and recovers by itself.
 */
export function useLive(ms = 10_000, enabled = true) {
  const { revalidate, state } = useRevalidator();
  const [lost, setLost] = useState(false);
  const idle = useRef(true);
  useEffect(() => { idle.current = state === "idle"; }, [state]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let fails = 0;
    let version: string | null = null;
    let refreshed = Date.now();
    const tick = async () => {
      if (document.visibilityState === "visible" && idle.current) {
        try {
          const res = await fetch("/app/pulse", { headers: { Accept: "application/json" } });
          if (!res.ok || !res.headers.get("content-type")?.includes("json")) throw new Error(`HTTP ${res.status}`);
          const { v } = (await res.json()) as { v: string };
          if (stopped) return;
          fails = 0;
          setLost(false);
          if ((version !== null && v !== version) || Date.now() - refreshed > FULL_REFRESH_MS) {
            refreshed = Date.now();
            revalidate();
          }
          version = v;
        } catch {
          if (stopped) return;
          fails += 1;
          if (fails >= 3) setLost(true);
        }
      }
      if (!stopped) timer = setTimeout(tick, ms);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, ms, revalidate]);

  return lost;
}

/**
 * On a full page load, Polaris creates each <s-select> before its options are there, so it falls back to the first
 * option and shows a setting that isn't the saved one. Puts the server's value back once, after the page is ready.
 */
export function fixSelects() {
  customElements.whenDefined("s-select").then(() => {
    for (const el of document.querySelectorAll<HTMLElement & { value: string }>("s-select[value]")) {
      const saved = el.getAttribute("value")!;
      if (el.value !== saved) el.value = saved;
    }
  }).catch(() => {});
}

export const Reconnecting = () => (
  <s-banner tone="warning" heading="Connection lost. Reconnecting…">
    This page updates again by itself as soon as the app can be reached.
  </s-banner>
);

const OFFLINE = "The app couldn't be reached, so nothing was saved. Check your connection and try again.";

/**
 * Wraps a page's form action in the browser. When the app can't be reached, the merchant gets a message and keeps
 * what they typed; without it the whole page would be replaced by an error screen.
 * Use as: export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);
 */
export async function guarded(serverAction: () => Promise<unknown>) {
  try {
    return await serverAction();
  } catch (e) {
    // Redirects (sign-in, after saving) and real answers such as "not found" go on as usual.
    if (e instanceof Response) throw e;
    if (isRouteErrorResponse(e) && e.status >= 400 && e.status < 500) throw e;
    console.error("[form]", e);
    // A 4xx/5xx status also keeps the page's data as it is instead of reloading it over the lost connection.
    return data({ ok: false, saved: false, kind: "message", error: OFFLINE, message: OFFLINE }, { status: 503 });
  }
}

const mounted = () => typeof window !== "undefined" && Boolean((window as unknown as { __appReady?: boolean }).__appReady);

/** Called once the app is running in the browser; errors after this point can be told apart from sign-in responses. */
export function markAppReady() {
  (window as unknown as { __appReady?: boolean }).__appReady = true;
}

/** An error that means "the app couldn't be reached just now", not a missing page or a bug. */
export function isConnectionError(e: unknown) {
  if (!mounted()) return false;
  // A proxy or restart page (HTML) in place of data arrives as a "200" or 5xx error response.
  if (isRouteErrorResponse(e)) return e.status < 300 || e.status >= 500;
  return e instanceof Error && /fetch|network|load failed|decode|turbo-stream|abort/i.test(e.message);
}

const WAITS = [2, 5, 10, 20, 30];

/** Full-page state while the app can't be reached: tries again by itself, waiting a little longer each time. */
export function ConnectionLost() {
  const { revalidate, state } = useRevalidator();
  const tries = useRef(0);
  useEffect(() => {
    if (state !== "idle") return;
    const timer = setTimeout(() => {
      tries.current += 1;
      revalidate();
    }, WAITS[Math.min(tries.current, WAITS.length - 1)] * 1000);
    return () => clearTimeout(timer);
  }, [state, revalidate]);
  return (
    <div role="status" style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", padding: "48px 16px", display: "flex", justifyContent: "center" }}>
      <div style={{ maxWidth: 460, background: "#fff", border: "1px solid #e1e3e5", borderRadius: 12, padding: 24 }}>
        <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Connection lost. Reconnecting…</h1>
        <p style={{ color: "#616a75", margin: "0 0 20px" }}>The page comes back by itself in a few seconds. Your settings and messages are safe.</p>
        <button type="button" disabled={state !== "idle"} onClick={() => revalidate()}
          style={{ font: "inherit", fontWeight: 600, padding: "8px 14px", borderRadius: 8, border: "1px solid #303030", background: "#303030", color: "#fff", cursor: "pointer" }}>
          {state === "idle" ? "Try now" : "Trying…"}
        </button>
      </div>
    </div>
  );
}
