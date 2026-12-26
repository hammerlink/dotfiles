import { join } from "@std/path";
import {
  $,
  capture,
  checkRelease,
  DOTFILES_CONFIG,
  githubLatest,
  HOME,
  installSystem,
  type Item,
  runScript,
  which,
  withArchive,
} from "./core.ts";

const SYSTEM_COMMANDS: Record<string, string> = {
  unzip: "unzip",
  xz: "xz-utils",
  cc: "build-essential",
  python3: "python3",
  "pkg-config": "pkg-config",
};

async function missingSystemPackages(): Promise<string[]> {
  const missing: string[] = [];
  for (const [cmd, pkg] of Object.entries(SYSTEM_COMMANDS)) {
    if (!(await which(cmd))) missing.push(pkg);
  }
  if (!(await capture("python3", ["-m", "pip", "--version"]))) {
    missing.push("python3-pip");
  }
  // `venv --help` works on Debian even when creating a venv would fail
  if (!(await capture("python3", ["-c", "import ensurepip; print(1)"]))) {
    missing.push("python3-venv");
  }
  if (!(await capture("pkg-config", ["--modversion", "openssl"]))) {
    missing.push("libssl-dev");
  }
  return missing;
}

const systemPackages: Item = {
  name: "system-packages",
  description: "compiler, Python and other build tools",
  check: async () => ({ upToDate: !(await missingSystemPackages()).length }),
  ensure: async () => {
    const missing = await missingSystemPackages();
    console.log(`==> Installing: ${missing.join(" ")}`);
    await installSystem(missing);
  },
};

const fish: Item = {
  name: "fish",
  description: "the shell",
  config: "fish",
  check: async () => ({ upToDate: Boolean(await which("fish")) }),
  ensure: () => installSystem(["fish"]),
};

const rust: Item = {
  name: "rust",
  description: "Rust and rust-analyzer, through rustup",
  dependsOn: ["system-packages"],
  check: async () => {
    if (!(await which("cargo"))) return { upToDate: false };
    // a distro's own Rust is updated by the distro
    if (!(await which("rustup"))) return { upToDate: true };
    // without the component, rustup's rust-analyzer command exists but fails
    if (!(await capture("rust-analyzer", ["--version"]))) {
      return { upToDate: false };
    }
    const out = await capture("rustup", ["check"]);
    if (/update available/i.test(out)) return { upToDate: false };
    if (!/up to date/i.test(out)) throw new Error("rustup check failed");
    return { upToDate: true };
  },
  ensure: async () => {
    if (await which("cargo")) await $`rustup update`;
    else await runScript("https://sh.rustup.rs", ["-s", "--", "-y"]);
    await $`rustup component add rust-analyzer`;
  },
};

const deno: Item = {
  name: "deno",
  description: "JavaScript runtime, also runs hup",
  check: () => checkRelease("deno", "denoland/deno"),
  ensure: async () => {
    await $`deno upgrade`;
  },
};

async function latestNode(): Promise<string> {
  const out = await capture("fnm", ["ls-remote", "--lts", "--latest"]);
  const version = out.match(/v\d+\.\d+\.\d+/)?.[0];
  if (!version) throw new Error("could not look up the latest Node LTS");
  return version;
}

const WITH_NODE = ["exec", "--using=default"];

const node: Item = {
  name: "node",
  description: "latest Node LTS",
  dependsOn: ["fnm"],
  check: async () => {
    if (!(await which("fnm"))) return { upToDate: false };
    const installed = await capture("fnm", [...WITH_NODE, "node", "--version"]);
    const latest = await latestNode();
    return { upToDate: installed === latest, installed, latest };
  },
  ensure: async () => {
    const version = await latestNode();
    await $`fnm install ${version}`;
    await $`fnm default ${version}`;
  },
};

const NVIM_BIN = join(HOME, ".local", "bin");
const NVIM_DIR = join(HOME, ".local", "opt", "nvim");

const nvim: Item = {
  name: "nvim",
  description: "the editor",
  config: "nvim",
  check: () => checkRelease("nvim", "neovim/neovim"),
  ensure: async () => {
    const version = await githubLatest("neovim/neovim");
    // the appimage needs FUSE 2, which Ubuntu no longer ships by default
    const name = `nvim-linux-${
      Deno.build.arch === "aarch64" ? "arm64" : "x86_64"
    }`;
    await withArchive(
      `https://github.com/neovim/neovim/releases/download/${version}/${name}.tar.gz`,
      async (dir) => {
        await $`rm -rf ${NVIM_DIR}`;
        await $`mkdir -p ${NVIM_DIR} ${NVIM_BIN}`;
        // the full path skips dax's own cp, which has no -a
        await $`/usr/bin/cp -a ${join(dir, name)}/. ${NVIM_DIR}`;
        await $`ln -sfn ${join(NVIM_DIR, "bin", "nvim")} ${
          join(NVIM_BIN, "nvim")
        }`;
      },
    );
  },
};

const OPENCODE_DIR = join(DOTFILES_CONFIG, "opencode");

function npm(command: string) {
  return $`fnm ${WITH_NODE} npm ${command}`.cwd(OPENCODE_DIR);
}

const opencode: Item = {
  name: "opencode",
  description: "AI coding agent",
  config: "opencode",
  dependsOn: ["node"],
  check: async () => {
    const release = await checkRelease("opencode", "sst/opencode");
    if (!release.upToDate) return release;
    const plugins = await npm("ls").noThrow().quiet();
    return { upToDate: plugins.code === 0, installed: release.installed };
  },
  ensure: async () => {
    // `opencode upgrade` never crosses a major version
    await runScript(
      "https://opencode.ai/install",
      ["-s", "--", "--no-modify-path"],
      "bash",
    );
    await npm("install");
  },
};

// nvim uses these to share the clipboard, on Wayland and X11
const clipboard: Item = {
  name: "clipboard",
  description: "lets nvim use the system clipboard",
  check: async () => ({
    upToDate: Boolean(await which("wl-copy") && await which("xclip")),
  }),
  ensure: () => installSystem(["wl-clipboard", "xclip"]),
};

export const packages: Item[] = [
  systemPackages,
  fish,
  rust,
  deno,
  node,
  nvim,
  opencode,
  clipboard,
];
