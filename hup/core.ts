import { dirname, fromFileUrl, join } from "@std/path";
import { build$, type SelectionItem } from "@david/dax";

export const HOME = Deno.env.get("HOME")!;
export const REPO_ROOT = join(dirname(fromFileUrl(import.meta.url)), "..");
export const DOTFILES_CONFIG = join(REPO_ROOT, ".config");

export const ASSUME_YES = Deno.args.some((a) => a === "--yes" || a === "-y");

export function prependPath(...dirs: string[]): void {
  Deno.env.set("PATH", [...dirs, Deno.env.get("PATH") ?? ""].join(":"));
}

// deno puts its own `node` shim on PATH, which hides a missing Node install
Deno.env.set(
  "PATH",
  (Deno.env.get("PATH") ?? "").split(":")
    .filter((d) => !d.endsWith("/node_compat_bin")).join(":"),
);

// freshly installed tools are not on the PATH hup was started with
prependPath(
  join(HOME, ".cargo", "bin"),
  join(HOME, ".local", "bin"),
  join(HOME, ".opencode", "bin"),
  join(HOME, ".deno", "bin"),
  join(HOME, ".local", "share", "fnm", "aliases", "default", "bin"),
);

export const $ = build$({});

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type CheckResult = {
  upToDate: boolean;
  installed?: string;
  latest?: string;
};

export type Item = {
  name: string;
  description?: string;
  dependsOn?: string[];
  /** directory under .config/ to symlink */
  config?: string;
  check?: () => Promise<CheckResult>;
  /** always runs when there is no check */
  ensure?: () => Promise<void>;
  /** a tool, only runs as `hup <tool>` */
  onDemand?: boolean;
};

export async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetching ${url} failed: HTTP ${res.status}`);
  return res;
}

// the release page redirect avoids the API limit of 60 requests per hour
export async function githubLatest(repo: string): Promise<string> {
  const res = await fetchOk(`https://github.com/${repo}/releases/latest`);
  await res.body?.cancel();
  const tag = res.url.split("/releases/tag/")[1];
  if (!tag) throw new Error(`no latest release found for ${repo}`);
  return decodeURIComponent(tag);
}

export async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}

/** Contents of a file, or "" when it does not exist. */
export async function readText(path: string): Promise<string> {
  try {
    return await Deno.readTextFile(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return "";
    throw e;
  }
}

export function stripV(v: string): string {
  return v.trim().replace(/^v/, "");
}

export async function which(cmd: string): Promise<string | undefined> {
  return await $.which(cmd);
}

export async function isArch(): Promise<boolean> {
  return Boolean(await which("pacman"));
}

const ARCH_NAMES: Record<string, string> = {
  "build-essential": "base-devel",
  "libssl-dev": "openssl",
  "openssh-server": "openssh",
  "pkg-config": "pkgconf",
  "python3": "python",
  "python3-pip": "python-pip",
  "python3-venv": "python",
  "xz-utils": "xz",
};

/** Takes Debian package names; translated on Arch. */
export async function installSystem(names: string[]): Promise<void> {
  if (await isArch()) {
    const arch = [...new Set(names.map((n) => ARCH_NAMES[n] ?? n))];
    await $`sudo pacman -S --needed --noconfirm ${arch}`;
    return;
  }
  if (!(await which("apt-get"))) {
    throw new Error("unsupported distro: neither apt-get nor pacman found");
  }
  await $`sudo apt-get update -q`;
  await $`sudo apt-get install -y ${names}`;
}

/** Output of a command, or "" when it is missing or prints nothing. */
export async function capture(
  cmd: string,
  args: string[] = [],
): Promise<string> {
  const { stdout } = await $`${cmd} ${args}`
    .noThrow().stdin("null").stdout("piped").stderr("null");
  return stdout.trim();
}

export async function runScript(
  url: string,
  args: string[] = [],
  shell = "sh",
): Promise<void> {
  const script = await fetchOk(url).then((r) => r.text());
  await $`${shell} ${args}`.stdinText(script);
}

/** Compares the installed version of a command with its latest release. */
export async function checkRelease(
  cmd: string,
  repo: string,
): Promise<CheckResult> {
  const version = await which(cmd) ? await capture(cmd, ["--version"]) : "";
  const installed = version.match(/\d+\.\d+\.\d+\S*/)?.[0];
  if (!installed) return { upToDate: false };
  const latest = stripV(await githubLatest(repo));
  return { upToDate: installed === latest, installed, latest };
}

/** Downloads and unpacks an archive; the folder is removed after `use`. */
export async function withArchive(
  url: string,
  use: (dir: string) => Promise<void>,
): Promise<void> {
  const res = await fetchOk(url);
  const tmpDir = await Deno.makeTempDir();
  try {
    const archive = join(tmpDir, "archive");
    const out = join(tmpDir, "out");
    await Deno.writeFile(archive, new Uint8Array(await res.arrayBuffer()));
    await Deno.mkdir(out);
    if (url.endsWith(".zip")) await $`unzip -q ${archive} -d ${out}`;
    else await $`tar xf ${archive} -C ${out}`;
    await use(out);
  } finally {
    await Deno.remove(tmpDir, { recursive: true });
  }
}

export type SymlinkState = "linked" | "missing" | "exists";

export async function symlinkState(
  src: string,
  dest: string,
): Promise<SymlinkState> {
  try {
    const st = await Deno.lstat(dest);
    return st.isSymlink && (await Deno.readLink(dest)) === src
      ? "linked"
      : "exists";
  } catch {
    return "missing";
  }
}

export async function ensureSymlink(
  src: string,
  dest: string,
  label: string,
): Promise<boolean> {
  const state = await symlinkState(src, dest);
  if (state === "linked") {
    console.log(`skip: ${label} already linked`);
    return true;
  }
  if (state === "exists") {
    // --yes never deletes existing files
    const ok = !ASSUME_YES && await $.confirm({
      message: `already exists: ${dest} — delete and relink?`,
      default: false,
    });
    if (!ok) {
      console.log(`skipped: ${label}`);
      return false;
    }
    await Deno.remove(dest, { recursive: true });
  }
  await Deno.mkdir(dirname(dest), { recursive: true });
  await Deno.symlink(src, dest);
  console.log(`linked: ${dest} -> ${src}`);
  return true;
}

export async function multiSelectNames(
  message: string,
  options: { name: string; label?: string; selected: boolean }[],
): Promise<Set<string>> {
  if (ASSUME_YES) {
    return new Set(options.filter((o) => o.selected).map((o) => o.name));
  }
  const picked = (await $.multiSelect({
    message,
    options: options.map((o) => ({
      text: o.label ?? o.name,
      selected: o.selected,
    })),
  })) as SelectionItem[];
  const labels = new Set(picked.map((p) => p.value));
  return new Set(
    options.filter((o) => labels.has(o.label ?? o.name)).map((o) => o.name),
  );
}
