// predev step (shopify.web.toml): `prisma generate` that doesn't block `npm run dev` on Windows.
//
// On Windows a running Node process (an earlier dev server, a preview, an editor extension) keeps
// node_modules/.prisma/client/query_engine-windows.dll.node open, so Prisma can't replace it and fails
// with "EPERM: operation not permitted, rename …". The JS client and types are written before that
// step, and the engine is the same Prisma version, so the app works; we warn instead of failing.
// Leftover *.tmp copies from earlier failed attempts (21 MB each) are removed.
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const root = join(import.meta.dirname, "..");
const clientDir = join(root, "node_modules", ".prisma", "client");

function cleanTmp() {
  try {
    for (const f of readdirSync(clientDir)) {
      if (/\.dll\.node\.tmp\d+$/.test(f)) {
        try {
          rmSync(join(clientDir, f), { force: true });
        } catch {
          // still locked; next run will try again
        }
      }
    }
  } catch {
    // no client yet
  }
}

cleanTmp();
const r = spawnSync("npx", ["prisma", "generate"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
cleanTmp();

if (r.status === 0) {
  process.stdout.write(out);
  process.exit(0);
}
if (/EPERM[^\n]*query_engine[^\n]*\.dll\.node/i.test(out)) {
  console.warn(
    "\n[prisma] The Prisma engine file is in use by another program (probably an earlier dev server)." +
      "\n[prisma] Client code was regenerated; keeping the existing engine and starting dev anyway." +
      "\n[prisma] If the app fails to start, close other terminals running the app and run `npm run dev` again.\n",
  );
  process.exit(0);
}
process.stderr.write(out);
process.exit(r.status ?? 1);
