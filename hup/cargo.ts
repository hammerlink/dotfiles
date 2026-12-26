import { join } from "@std/path";
import {
  $,
  capture,
  checkRelease,
  type CheckResult,
  fetchOk,
  githubLatest,
  HOME,
  type Item,
  stripV,
  which,
  withArchive,
} from "./core.ts";

const CARGO_BIN = join(HOME, ".cargo", "bin");
const ARCH = Deno.build.arch;

// static musl builds also run on distros with an older glibc
const TARGET_ARGS = ["musl", "gnu"].flatMap((libc) => [
  "--targets",
  `${ARCH}-unknown-linux-${libc}`,
]);

const RELEASES: Record<
  string,
  { repo: string; asset: (version: string) => string }
> = {
  atuin: {
    repo: "atuinsh/atuin",
    asset: () => `atuin-${ARCH}-unknown-linux-musl.tar.gz`,
  },
  ripgrep: {
    repo: "BurntSushi/ripgrep",
    asset: (v) =>
      `ripgrep-${v}-${ARCH}-unknown-linux-${
        ARCH === "aarch64" ? "gnu" : "musl"
      }.tar.gz`,
  },
  "fd-find": {
    repo: "sharkdp/fd",
    asset: (v) => `fd-v${v}-${ARCH}-unknown-linux-musl.tar.gz`,
  },
  zellij: {
    repo: "zellij-org/zellij",
    asset: () => `zellij-${ARCH}-unknown-linux-musl.tar.gz`,
  },
  fnm: {
    repo: "Schniz/fnm",
    asset: () => ARCH === "aarch64" ? "fnm-arm64.zip" : "fnm-linux.zip",
  },
  "tree-sitter-cli": {
    repo: "tree-sitter/tree-sitter",
    asset: () =>
      `tree-sitter-cli-linux-${ARCH === "aarch64" ? "arm64" : "x64"}.zip`,
  },
  just: {
    repo: "casey/just",
    asset: (v) => `just-${v}-${ARCH}-unknown-linux-musl.tar.gz`,
  },
};

async function installBinary(url: string, binary: string): Promise<void> {
  console.log(`==> Downloading ${url}`);
  await withArchive(url, async (dir) => {
    const found = (await capture("find", [dir, "-type", "f", "-name", binary]))
      .split("\n")[0];
    if (!found) throw new Error(`${binary} not found in ${url}`);
    await $`install -Dm755 ${found} ${join(CARGO_BIN, binary)}`;
  });
}

// this endpoint does not count towards the limit
async function apiLimitHit(): Promise<boolean> {
  try {
    const res = await fetchOk("https://api.github.com/rate_limit");
    return (await res.json()).resources.core.remaining < 10;
  } catch {
    return true;
  }
}

async function downloadCrate(crate: string, binary: string): Promise<void> {
  const { repo, asset } = RELEASES[crate];
  const tag = await githubLatest(repo);
  await installBinary(
    `https://github.com/${repo}/releases/download/${tag}/${asset(stripV(tag))}`,
    binary,
  );
}

async function checkCrate(crate: string, binary: string): Promise<CheckResult> {
  const path = await which(binary);
  if (!path) return { upToDate: false };
  // cargo-tools updates what cargo knows; direct downloads are checked here
  const downloaded = path === join(CARGO_BIN, binary) && crate in RELEASES &&
    !(await capture("cargo", ["install", "--list"])).split("\n")
      .some((l) => l.startsWith(`${crate} v`));
  if (!downloaded) return { upToDate: true };
  return await checkRelease(binary, RELEASES[crate].repo);
}

/** A tool downloaded from its GitHub release, without needing Rust. */
function release(
  name: string,
  description: string,
  opts: Partial<Item> = {},
  crate = name,
): Item {
  return {
    name,
    description,
    check: () => checkCrate(crate, name),
    ensure: () => downloadCrate(crate, name),
    ...opts,
  };
}

const BINSTALL_URL =
  "https://github.com/cargo-bins/cargo-binstall/releases/download/v1.22.0/cargo-binstall-x86_64-unknown-linux-musl.tgz";

const cargoBinstall: Item = {
  name: "cargo-binstall",
  description: "installs prebuilt cargo tools",
  dependsOn: ["rust"],
  check: async () => ({ upToDate: Boolean(await which("cargo-binstall")) }),
  ensure: async () => {
    if (ARCH === "x86_64") {
      try {
        await installBinary(BINSTALL_URL, "cargo-binstall");
        return;
      } catch (e) {
        console.log(`download failed (${e}); falling back to cargo install`);
      }
    }
    await $`cargo install --locked cargo-binstall`;
  },
};

const cargoInstallUpdate: Item = {
  name: "cargo-install-update",
  description: "finds updates for cargo tools",
  dependsOn: ["cargo-binstall"],
  check: async () => ({
    upToDate: Boolean(await which("cargo-install-update")),
  }),
  ensure: async () => {
    if (await apiLimitHit()) {
      console.log("GitHub API limit hit, skipping cargo binstall");
    } else {
      const res =
        await $`cargo binstall -y --no-discover-github-token ${TARGET_ARGS} --disable-strategies compile cargo-update`
          .env("GITHUB_TOKEN", undefined).noThrow();
      if (res.code === 0) return;
      console.log("cargo binstall failed for cargo-update, falling back");
    }
    await $`cargo install --locked cargo-update`;
  },
};

const cargoTools: Item = {
  name: "cargo-tools",
  description: "updates everything installed with cargo",
  dependsOn: ["cargo-binstall", "cargo-install-update"],
  ensure: async () => {
    await $`cargo install-update -a`;
  },
};

export const crates: Item[] = [
  release("atuin", "shell history search", { config: "atuin" }),
  release("rg", "fast text search", {}, "ripgrep"),
  release("fd", "fast file search", {}, "fd-find"),
  release("zellij", "terminal tabs and panes", { config: "zellij" }),
  release("just", "runs project commands"),
  // LazyVim's own install of it fails on the first start
  release("tree-sitter", "builds nvim's syntax parsers", {
    dependsOn: ["system-packages"],
  }, "tree-sitter-cli"),
  // its release is a zip file
  release("fnm", "installs and switches Node versions", {
    dependsOn: ["system-packages"],
  }),
  cargoBinstall,
  cargoInstallUpdate,
  cargoTools,
];
