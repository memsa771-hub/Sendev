// `npm run dev`: a Cloudflare tunnel that works on networks where Shopify CLI's built-in one breaks.
//
// Why, on this network:
// - cloudflared asks api.trycloudflare.com for a tunnel with a ~15 s limit; that API often takes 5–15 s here,
//   so cloudflared gives up ("context deadline exceeded"). We ask for the tunnel ourselves with a longer
//   limit and retries, then hand cloudflared the credentials.
// - QUIC (UDP) and IPv6 don't work reliably here, so the tunnel runs over HTTP/2 on IPv4.
// - The CLI opens the app before DNS knows the new address, so the router caches "not found" for
//   minutes. We wait until Cloudflare's DNS and this computer's DNS both resolve it, then run
//   `shopify app dev --tunnel-url …`.
// - It runs the main config (shopify.app.toml). shopify.app.local.toml has no webhook subscriptions (it is
//   for localhost-only runs), so with it Shopify never sends orders/create and no message goes out.
import { execFileSync, spawn } from "node:child_process";
import process from "node:process";
import { Resolver, lookup } from "node:dns/promises";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The local port Shopify's dev proxy listens on and the tunnel forwards to. Picked at start-up so it is free
// on BOTH 127.0.0.1 and ::1 — e.g. Docker often holds 127.0.0.1:3000 while Shopify binds ::1:3000, and then
// the tunnel delivers Shopify's webhooks to the Docker container instead of this app.
let PORT = Number(process.env.DEV_PORT || 3100);
const root = join(import.meta.dirname, "..");
const bundled = join(root, "node_modules", "@shopify", "cli", "bin", process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
const cloudflaredBin = existsSync(bundled) ? bundled : "cloudflared";
const log = (m) => console.log(`\x1b[36m[tunnel]\x1b[0m ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let tunnel;
let dev;
let credsFile;
const cleanup = () => {
  if (credsFile) rmSync(credsFile, { force: true });
  credsFile = undefined;
};
const stop = (code = 0) => {
  dev?.kill();
  tunnel?.kill();
  cleanup();
  process.exit(code);
};
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

/** True if nothing listens on this port on the given address. */
const freeOn = (port, host) =>
  new Promise((resolve) => {
    const srv = createServer().once("error", (e) => resolve(e.code === "EADDRNOTAVAIL")).once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });

/** First port from `start` that is free on IPv4 and IPv6 localhost. */
async function findFreePort(start) {
  for (let port = start; port < start + 200; port++) {
    if ((await freeOn(port, "127.0.0.1")) && (await freeOn(port, "::1"))) return port;
  }
  throw new Error(`No free local port between ${start} and ${start + 199}.`);
}

/** Asks Cloudflare for a quick tunnel (hostname + credentials), with a long timeout and retries. */
async function requestTunnel() {
  let last;
  for (let i = 1; i <= 5; i++) {
    try {
      const res = await fetch("https://api.trycloudflare.com/tunnel", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(45_000),
      });
      const json = await res.json();
      if (!json.success || !json.result?.hostname) throw new Error(`Cloudflare said: ${JSON.stringify(json.errors ?? json).slice(0, 200)}`);
      return json.result;
    } catch (e) {
      last = e;
      log(`Cloudflare is slow (${e.name === "TimeoutError" ? "no answer in 45 s" : e.message}), retrying ${i}/5…`);
      await sleep(2000 * i);
    }
  }
  throw new Error(`Couldn't get a tunnel from Cloudflare: ${last?.message}. Check the internet connection and try again.`);
}

/** Runs cloudflared for that tunnel and resolves with the public URL once a connection is registered. */
async function startTunnel() {
  const t = await requestTunnel();
  credsFile = join(tmpdir(), `mfs-dev-tunnel-${t.id}.json`);
  writeFileSync(credsFile, JSON.stringify({ AccountTag: t.account_tag, TunnelSecret: t.secret, TunnelID: t.id }));
  const url = `https://${t.hostname}`;
  return new Promise((resolve, reject) => {
    tunnel = spawn(cloudflaredBin, [
      "tunnel", "--no-autoupdate", "--protocol", "http2", "--edge-ip-version", "4",
      "run", "--credentials-file", credsFile, "--url", `http://localhost:${PORT}`, t.id,
    ], { windowsHide: true });
    let tail = "";
    const timer = setTimeout(() => reject(new Error("cloudflared didn't connect within 60 seconds.")), 60_000);
    const onData = (buf) => {
      const text = buf.toString();
      tail = (tail + text).slice(-600);
      if (/Registered tunnel connection/i.test(text)) {
        clearTimeout(timer);
        cleanup(); // cloudflared has read the credentials
        resolve(url);
      }
    };
    tunnel.stdout.on("data", onData);
    tunnel.stderr.on("data", onData);
    tunnel.on("exit", (code) => {
      clearTimeout(timer);
      if (dev) log(`Tunnel stopped (code ${code}). Press Ctrl+C and run npm run dev again.`);
      else reject(new Error(`cloudflared exited (code ${code}) before connecting.\n${tail.trim().split("\n").slice(-3).join("\n")}`));
    });
  });
}

/** Waits until the host resolves on 1.1.1.1 and on the system resolver (what the browser uses). */
async function waitForDns(host) {
  const cf = new Resolver();
  cf.setServers(["1.1.1.1", "8.8.8.8"]);
  const deadline = Date.now() + 180_000;
  let publicOk = false;
  while (Date.now() < deadline) {
    if (!publicOk) publicOk = await cf.resolve4(host).then(() => true, () => false);
    // Ask the local resolver only once the name is public, so it never caches a "not found".
    if (publicOk && (await lookup(host).then(() => true, () => false))) return;
    await sleep(publicOk ? 3000 : 1500);
  }
  throw new Error(
    publicOk
      ? `${host} is live, but this computer's DNS still can't find it. Set Wi-Fi DNS to 1.1.1.1 and 8.8.8.8, run "ipconfig /flushdns", then try again.`
      : `${host} never appeared on public DNS.`,
  );
}

/** Is this PID a running Node process (a live `shopify app dev`)? PIDs get reused by other programs. */
function isNodeProcess(pid) {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      return /^"node(\.exe)?"/im.test(out.trim());
    }
    return /node/.test(execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" }));
  } catch {
    return false;
  }
}

/**
 * Removes `shopify app dev` lock files left behind when a previous run was closed abruptly
 * (terminal closed, laptop slept). Otherwise the CLI refuses to start and suggests killing a PID
 * that Windows may already have given to another program.
 */
function clearStaleDevLocks() {
  const dir = join(root, ".shopify", "dev");
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const file = join(dir, name);
    try {
      const { pid } = JSON.parse(readFileSync(file, "utf8"));
      if (pid && !isNodeProcess(pid)) {
        rmSync(file, { force: true });
        log(`Removed a leftover lock from an earlier dev run (process ${pid} has ended).`);
      }
    } catch {
      // not a lock file we understand; leave it
    }
  }
}

async function main() {
  PORT = await findFreePort(PORT);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      log(`Opening Cloudflare tunnel to localhost:${PORT} (attempt ${attempt}/3)…`);
      const url = await startTunnel();
      log(`Tunnel up: ${url}`);
      log("Waiting until DNS knows the address…");
      await waitForDns(new URL(url).hostname);
      if (process.argv.includes("--check")) {
        log("[32mTunnel and DNS work on this network.[0m");
        return stop(0);
      }
      log("DNS ready. Starting Shopify dev.");
      clearStaleDevLocks();
      dev = spawn("npx", ["shopify", "app", "dev", "--tunnel-url", `${url}:${PORT}`, ...process.argv.slice(2).filter((a) => a !== "--check")], {
        cwd: root, stdio: "inherit", shell: process.platform === "win32",
      });
      dev.on("exit", (code) => stop(code ?? 0));
      return;
    } catch (e) {
      log(`\x1b[31m${e.message}\x1b[0m`);
      tunnel?.kill();
      tunnel = undefined;
      cleanup();
      if (attempt === 3) stop(1);
      await sleep(2000);
    }
  }
}

main();
