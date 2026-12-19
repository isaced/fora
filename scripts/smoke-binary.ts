#!/usr/bin/env bun
/**
 * End-to-end smoke test for a compiled fora binary.
 *
 * Runs the binary without Bun on PATH assumptions and checks:
 *   1. `--version` reports the source version.
 *   2. Built-in engines are compiled in.
 *   3. A local mock V2EX endpoint serves `fora hot --site smoke --json`.
 *   4. External adapters load from disk (AOT build keeps code-from-disk).
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { VERSION } from "../src/core/version.ts";

const asset = process.argv[2];
if (!asset) {
  console.error("usage: bun run scripts/smoke-binary.ts <path-to-fora-binary>");
  process.exit(2);
}

const binary = resolve(asset);
const temp = await mkdtemp(join(tmpdir(), "fora-smoke-"));
const configHome = join(temp, "config");
const cacheHome = join(temp, "cache");

const env: Record<string, string | undefined> = {
  ...process.env,
  XDG_CONFIG_HOME: configHome,
  XDG_CACHE_HOME: cacheHome,
  NO_COLOR: "1",
};
for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
  delete env[key];
}

async function run(args: string[]): Promise<string> {
  const proc = Bun.spawn([binary, ...args], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 30_000);
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (code !== 0) {
    throw new Error(
      `fora ${args.join(" ")} exited with ${code}\nstdout: ${stdout}\nstderr: ${stderr}`,
    );
  }
  return stdout;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/api/topics/hot.json") {
        return new Response("not found", { status: 404 });
      }
      return Response.json([
        {
          id: 42,
          title: "Smoke topic",
          url: `${url.origin}/t/42`,
          content: "A local fixture topic.",
          content_rendered: "<p>A local fixture topic.</p>",
          replies: 3,
          created: 1700000000,
          last_touched: 1700000100,
          member: { username: "smoke" },
          node: { id: 1, name: "test", title: "Test" },
        },
      ]);
    },
  });

  try {
    const version = (await run(["--version"])).trim();
    assert(version === VERSION, `expected version ${VERSION}, got ${version}`);

    const engines = JSON.parse(await run(["engines", "list", "--json"])) as {
      schema?: string;
      data?: Array<{ engine: string; source: string }>;
    };
    assert(engines.schema === "fora/v1", "engines list did not return a fora/v1 envelope");
    const engineNames = new Set(engines.data?.map((entry) => entry.engine));
    for (const engine of [
      "discourse",
      "discourse-rss",
      "flarum",
      "hn",
      "nodebb",
      "rss",
      "ruby-china",
      "v2ex",
    ]) {
      assert(engineNames.has(engine), `missing built-in engine: ${engine}`);
    }

    const configDir = join(configHome, "fora");
    await mkdir(join(configDir, "adapters"), { recursive: true });
    await writeFile(
      join(configDir, "config.yaml"),
      `sites:\n  - name: smoke\n    engine: v2ex\n    base_url: http://127.0.0.1:${server.port}\n`,
    );

    const hot = JSON.parse(await run(["hot", "--site", "smoke", "--json"])) as {
      schema?: string;
      data?: Array<{ title: string; site: string }>;
    };
    assert(hot.schema === "fora/v1", "hot did not return a fora/v1 envelope");
    assert(hot.data?.length === 1, `expected 1 mock topic, got ${hot.data?.length ?? 0}`);
    assert(hot.data[0]!.title === "Smoke topic", `unexpected mock topic title: ${hot.data[0]!.title}`);
    assert(hot.data[0]!.site === "smoke", `unexpected mock topic site: ${hot.data[0]!.site}`);

    await writeFile(
      join(configDir, "adapters", "smoke-engine.js"),
      `export default {
  engine: "smoke-engine",
  capabilities: { hot: false, latest: true, hotPeriods: false, topic: false, search: false, categories: false },
  async detect() { return false; },
  async hot() { return []; },
  async latest() { return []; },
  async topic() { throw new Error("unsupported"); },
  async search() { return []; },
  async categories() { return []; },
};
`,
    );
    const withExternal = JSON.parse(await run(["engines", "list", "--json"])) as {
      data?: Array<{ engine: string; source: string }>;
    };
    const external = withExternal.data?.find((entry) => entry.engine === "smoke-engine");
    assert(external, "external adapter from config/adapters was not loaded");
    assert(external.source === "external", `expected external source, got ${external.source}`);

    console.log(`smoke ok: ${asset} (${version})`);
  } finally {
    server.stop(true);
    await rm(temp, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`smoke failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
