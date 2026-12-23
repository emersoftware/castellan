// @ts-check
// Packs the Codex and Claude Code keepers into one archive that runs on plain Node, for public/play.sh:
// `node bundle.mjs <player.tgz>`. The code stays readable: people run it on their computers.
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const here = import.meta.dirname;
const [archive] = process.argv.slice(2);
if (!archive) throw new Error("usage: node bundle.mjs <player.tgz>");
const out = await mkdtemp(join(tmpdir(), "castellan-bundle-"));
try {
  await build({
    entryPoints: ["player.mjs", "codex/agent.mjs", "claude-code/prepare.mjs", "claude-code/first-turn.mjs", "claude-code/stop-hook.mjs"].map(file => join(here, file)),
    outdir: out, outbase: here, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning",
    // The open arena runs only from the repository, inside its containers.
    external: ["../../open-arena/*"],
  });
  for (const file of ["codex/play.sh", "codex/agent.sh", "claude-code/play.sh", "claude-code/stop-hook.sh", "claude-code/settings.json"]) await cp(join(here, file), join(out, file));
  execFileSync("tar", ["-czf", resolve(archive), "-C", out, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
} finally {
  await rm(out, { recursive: true, force: true });
}
