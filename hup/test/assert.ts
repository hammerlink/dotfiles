#!/usr/bin/env -S deno run --allow-all
// Per-stage assertions for hup's container integration test.
import { $ } from "@david/dax";
import { join } from "@std/path";
import { HOME } from "../core.ts";

const stage = Deno.args[0];

const EXPECTED_BINS = [
  "deno",
  "cargo",
  "rustc",
  "fish",
  "nvim",
  "node",
  "atuin",
  "rg",
  "zellij",
  "fnm",
  "just",
];

function fail(msg: string): never {
  console.error(`FAIL [${stage}]: ${msg}`);
  Deno.exit(1);
}

async function has(bin: string): Promise<boolean> {
  return (await $`command -v ${bin}`.noThrow().text()).trim() !== "";
}

if (!stage) fail("usage: assert.ts <from-scratch|idempotent>");

for (const bin of EXPECTED_BINS) {
  if (!(await has(bin))) fail(`expected binary on PATH: ${bin}`);
}

// nvim installs as an AppImage that cannot execute without FUSE; assert the
// file exists rather than running it.
try {
  await Deno.chmod(join(HOME, ".local", "bin", "nvim"), 0o755);
  await Deno.stat(join(HOME, ".local", "bin", "nvim"));
} catch {
  fail("expected nvim binary at ~/.local/bin/nvim");
}

// nix is disabled in these stages.
if (await has("nix")) fail("nix should be disabled but was installed");

console.log(`OK [${stage}]`);
