// npm run dev:tunnel — starts a Cloudflare quick tunnel that ignores any cloudflared config in the
// user's home folder (a catch-all 404 rule there breaks the Shopify CLI's own tunnel), then runs
// `shopify app dev` on that tunnel. Retries while Cloudflare's tunnel service is slow to answer.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const PORT = 8081; // the Shopify CLI's local proxy listens here when given a tunnel URL with this port
const ATTEMPTS = 8;
const binDir = path.join("node_modules", "@shopify", "cli", "bin");
const cloudflared = [path.join(binDir, "cloudflared.exe"), path.join(binDir, "cloudflared")].find(existsSync);
if (!cloudflared) {
  console.error("cloudflared wasn't found in node_modules/@shopify/cli/bin. Run `npm install` first.");
  process.exit(1);
}
mkdirSync(path.join("node_modules", ".cache"), { recursive: true });
const emptyConfig = path.join("node_modules", ".cache", "cloudflared-empty.yml");
writeFileSync(emptyConfig, "");

/** Starts one tunnel; resolves with its address and process, or null when Cloudflare didn't give one. */
function startTunnel() {
  return new Promise((resolve) => {
    const child = spawn(cloudflared, ["--config", emptyConfig, "tunnel", "--protocol", "http2", "--no-autoupdate", "--url", `http://[::1]:${PORT}`]);
    let url = null;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const onData = (buf) => {
      const text = buf.toString();
      url ??= text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null;
      if (url && /Registered tunnel connection/.test(text)) finish({ url, child });
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", () => finish(null));
    setTimeout(() => { if (!done) { child.kill(); finish(null); } }, 90_000);
  });
}

let tunnel = null;
for (let n = 1; n <= ATTEMPTS && !tunnel; n++) {
  console.log(`Starting a Cloudflare tunnel (attempt ${n} of ${ATTEMPTS})...`);
  tunnel = await startTunnel();
  if (!tunnel && n < ATTEMPTS) await new Promise((r) => setTimeout(r, 10_000));
}
if (!tunnel) {
  console.error("Cloudflare's tunnel service didn't answer. Try again in a few minutes.");
  process.exit(1);
}
console.log(`Tunnel ready: ${tunnel.url}\nStarting the Shopify dev server on it...\n`);

const dev = spawn("npx", ["shopify", "app", "dev", "--tunnel-url", `${tunnel.url}:${PORT}`, ...process.argv.slice(2)], { stdio: "inherit", shell: true });
const stop = () => { tunnel.child.kill(); };
dev.on("exit", (code) => { stop(); process.exit(code ?? 0); });
process.on("SIGINT", () => { dev.kill("SIGINT"); stop(); });
