import { join } from "@std/path";
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@^1";
import { exists, REPO_ROOT } from "../../core.ts";

const PRIVATE = `
import { join } from "@std/path";
import { $, REPO_ROOT } from "../hup/core.ts";
const fake = (name: string) => ({
  name,
  check: async () => ({ upToDate: false }),
  ensure: async () => {
    await $\`true\`;
    await Deno.writeTextFile(join(REPO_ROOT, "..", "ran-" + name), "");
  },
});
export const items = [
  fake("on"),
  fake("off"),
  { name: "tool", onDemand: true, ensure: fake("tool").ensure },
  { name: "list", onDemand: true, ensure: fake("list").ensure },
];
`;

type Sandbox = {
  dir: string;
  repo: string;
  configPath: string;
  hup: (...args: string[]) => Promise<{ code: number; output: string }>;
  git: (cwd: string, ...args: string[]) => Promise<void>;
  /** Names of the fake items that were installed. */
  ran: () => string[];
};

const denoDir = JSON.parse(
  new TextDecoder().decode(
    new Deno.Command(Deno.execPath(), { args: ["info", "--json"] })
      .outputSync().stdout,
  ),
).denoDir;

/** Runs a copy of hup in its own HOME, with a local remote to pull from. */
async function sandbox(fn: (s: Sandbox) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: "hup-test-" });
  const home = join(dir, "home");
  const remote = join(dir, "remote");
  const repo = join(dir, "repo");
  const configPath = join(home, ".config", "hup", "config.json");
  const env = {
    HOME: home,
    PATH: Deno.env.get("PATH")!,
    DENO_DIR: denoDir,
    NO_COLOR: "1",
  };
  const run = async (cmd: string, args: string[], cwd: string) => {
    const { code, stdout, stderr } = await new Deno.Command(cmd, {
      args,
      cwd,
      env,
      clearEnv: true,
      stdin: "null",
    }).output();
    const decoder = new TextDecoder();
    return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
  };
  const git = async (cwd: string, ...args: string[]) => {
    const res = await run("git", args, cwd);
    if (res.code !== 0) throw new Error(res.output);
  };
  try {
    await Deno.mkdir(join(home, ".local", "bin"), { recursive: true });
    await Deno.mkdir(join(home, ".config", "hup"), { recursive: true });
    // hup puts this folder first on PATH: nothing here may become root
    const alacritty = join(home, ".local", "bin", "alacritty");
    const stubs = {
      sudo: "echo 'sudo called in a test' >&2; exit 1",
      alacritty: "echo alacritty 0.17.0",
      "fc-list": "echo FiraCode Nerd Font Mono",
      readlink: `echo ${alacritty}`,
      pacman: "exit 1",
      "xdg-terminal-exec": "exit 1",
    };
    for (const [name, script] of Object.entries(stubs)) {
      await Deno.writeTextFile(
        join(home, ".local", "bin", name),
        `#!/bin/sh\n${script}\n`,
        { mode: 0o755 },
      );
    }
    await Deno.writeTextFile(
      join(home, ".gitconfig"),
      `[user]
  name = t
  email = t@t
[init]
  defaultBranch = main
[url "/nonexistent/"]
  insteadOf = https://
`,
    );
    await Deno.mkdir(remote);
    await run("cp", ["-r", join(REPO_ROOT, "hup"), remote], dir);
    await Deno.writeTextFile(join(remote, ".gitignore"), "/private/\n");
    await git(remote, "init", "-q");
    await git(remote, "add", "-A");
    await git(remote, "commit", "-qm", "first");
    await git(dir, "clone", "-q", remote, repo);
    await Deno.mkdir(join(repo, "private"));
    await Deno.writeTextFile(join(repo, "private", "hup.ts"), PRIVATE);
    await Deno.writeTextFile(configPath, '{ "enabled": ["on"] }');
    await fn({
      dir,
      repo,
      configPath,
      git,
      hup: (...args) =>
        run(Deno.execPath(), [
          ...["run", "--allow-all", join(repo, "hup", "mod.ts")],
          ...args,
        ], dir),
      ran: () =>
        [...Deno.readDirSync(dir)].map((e) => e.name)
          .filter((n) => n.startsWith("ran-")).map((n) => n.slice(4)).sort(),
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function commitToRemote({ dir, git }: Sandbox): Promise<void> {
  const remote = join(dir, "remote");
  const mod = join(remote, "hup", "mod.ts");
  const text = await Deno.readTextFile(mod);
  await Deno.writeTextFile(
    mod,
    text.replace("const HELP", 'console.log("NEW CODE");\nconst HELP'),
  );
  await git(remote, "commit", "-qam", "second");
}

const count = (text: string, part: string) => text.split(part).length - 1;

Deno.test("plain hup skips tools and items that are off", () =>
  sandbox(async ({ hup, ran }) => {
    const { code, output } = await hup();
    assertEquals(code, 0, output);
    assertEquals(ran(), ["on"]);
    assertStringIncludes(output, "Profiles not used here: terminal");
    assertStringIncludes(output, "private item ignored, name taken: list");
  }));

Deno.test("a private file with setups still loads", () =>
  sandbox(async ({ hup, ran, repo, configPath }) => {
    await Deno.writeTextFile(
      join(repo, "private", "hup.ts"),
      PRIVATE.replace(
        /export const items[^]*/,
        'export const setups = [{ kind: "package", ...fake("old-setup") }];',
      ),
    );
    await Deno.writeTextFile(configPath, '{ "setup": { "old-setup": true } }');
    const { code, output } = await hup();
    assertEquals(code, 0, output);
    assertEquals(ran(), ["old-setup"]);
    assertEquals(JSON.parse(await Deno.readTextFile(configPath)), {
      profiles: [],
      disabled: [],
      enabled: ["old-setup"],
    });
  }));

Deno.test("a private profile works, and stays when it is missing", () =>
  sandbox(async ({ hup, ran, repo, configPath }) => {
    const file = join(repo, "private", "hup.ts");
    await Deno.writeTextFile(
      file,
      PRIVATE + `
export const profiles = ["home", "ide"].map((name) => (
  { name, description: "", items: ["off"], preselected: () => true }
));`,
    );
    await Deno.writeTextFile(configPath, '{ "profiles": [] }');
    const { code, output } = await hup("enable", "home");
    assertEquals(code, 0, output);
    assertStringIncludes(output, "private profile ignored, name taken: ide");
    assertEquals(ran(), ["off"]);

    await Deno.remove(file);
    assertEquals((await hup("config", "--yes")).code, 0);
    const config = JSON.parse(await Deno.readTextFile(configPath));
    assertEquals(config.profiles, ["home"]);
  }));

Deno.test("--yes leaves private profiles alone, and disable is remembered", () =>
  sandbox(async ({ hup, ran, repo, configPath }) => {
    await Deno.writeTextFile(
      join(repo, "private", "hup.ts"),
      PRIVATE + `
export const profiles = [
  { name: "home", description: "", items: ["off"], preselected: () => true },
];`,
    );
    const config = async () => JSON.parse(await Deno.readTextFile(configPath));
    await Deno.writeTextFile(configPath, '{ "profiles": [] }');
    for (const args of [[], ["--yes"], ["config", "--yes"]]) {
      assertEquals((await hup(...args)).code, 0);
      assertEquals(await config(), { profiles: [], enabled: [], disabled: [] });
    }
    assertEquals(ran(), []);

    await Deno.remove(configPath);
    await hup("config", "--yes");
    const fresh = await config();
    assertEquals(
      [...fresh.profiles, ...fresh.disabled].includes("home"),
      false,
    );
    await Deno.writeTextFile(configPath, '{ "profiles": [] }');

    assertEquals((await hup("disable", "home")).code, 0);
    for (const args of [["--yes"], ["config", "--yes"]]) {
      assertEquals((await hup(...args)).code, 0);
      assertEquals(await config(), {
        profiles: [],
        enabled: [],
        disabled: ["home"],
      });
    }

    assertEquals((await hup("enable", "home")).code, 0);
    assertEquals(await config(), {
      profiles: ["home"],
      enabled: [],
      disabled: [],
    });
  }));

Deno.test("a private clone moves to the current address, once", () =>
  sandbox(async ({ hup, repo, git }) => {
    const dir = join(repo, "private");
    const path = "/hendrik/dotfiles-private.git";
    const old = `ssh://git@old-name:2222${path}`;
    await git(dir, "init", "-q");
    await git(dir, "remote", "add", "origin", old);
    const config = () => Deno.readTextFile(join(dir, ".git", "config"));

    assertStringIncludes((await hup()).output, "Private settings now come");
    const moved = await config();
    assertStringIncludes(moved, `\turl = https://forgejo.hammernet${path}`);
    assertStringIncludes(moved, `pushurl = ${old}`);
    assertStringIncludes(moved, "sslCAInfo = ");

    await hup();
    assertEquals(await config(), moved);

    const other = `ssh://git@old-name:2222/someone/else.git`;
    await git(dir, "remote", "set-url", "origin", other);
    await hup();
    assertStringIncludes(await config(), `\turl = ${other}`);
  }));

Deno.test("a broken config is reported and left untouched", () =>
  sandbox(async ({ hup, ran, configPath }) => {
    const broken = '{ "enabled": ["on", }';
    await Deno.writeTextFile(configPath, broken);
    for (const args of [[], ["list"], ["config", "--yes"]]) {
      const { code, output } = await hup(...args);
      assertEquals(code, 1);
      assertStringIncludes(output, `invalid config ${configPath}`);
    }
    assertEquals(await Deno.readTextFile(configPath), broken);
    assertEquals(ran(), []);
  }));

Deno.test("hup config keeps names it does not know", () =>
  sandbox(async ({ hup, configPath }) => {
    await Deno.writeTextFile(configPath, '{ "enabled": ["on", "gone"] }');
    assertEquals((await hup("config", "--yes")).code, 0);
    assertEquals(JSON.parse(await Deno.readTextFile(configPath)), {
      profiles: [],
      disabled: [],
      enabled: ["on", "gone"],
    });
  }));

Deno.test("a bare item name installs nothing", () =>
  sandbox(async ({ hup, ran }) => {
    for (const name of ["rg", "off", "terminal"]) {
      const { code, output } = await hup(name);
      assertEquals(code, 1);
      assertStringIncludes(output, `hup install ${name}`);
    }
    const { code, output } = await hup("nonsense");
    assertEquals(code, 1);
    assertStringIncludes(output, "Usage:");
    assertEquals(ran(), []);
  }));

Deno.test("hup install takes any item but no tools", () =>
  sandbox(async ({ hup, ran, configPath }) => {
    const before = await Deno.readTextFile(configPath);
    const refused = await hup("install", "off", "tool");
    assertEquals(refused.code, 1);
    assertStringIncludes(refused.output, "hup tool");
    assertEquals(ran(), []);

    assertEquals((await hup("install", "off")).code, 0);
    assertEquals(ran(), ["off"]);
    assertEquals(await Deno.readTextFile(configPath), before);
  }));

Deno.test("hup <tool> runs only that tool", () =>
  sandbox(async ({ hup, ran }) => {
    assertEquals((await hup("tool", "extra")).code, 1);
    assertEquals(ran(), []);
    assertEquals((await hup("tool")).code, 0);
    assertEquals(ran(), ["tool"]);
  }));

Deno.test("a pull with new commits restarts once", () =>
  sandbox(async (s) => {
    await commitToRemote(s);
    const { code, output } = await s.hup();
    assertEquals(code, 0, output);
    assertEquals(count(output, "restarting hup"), 1);
    assertEquals(count(output, "NEW CODE"), 1);
    assertEquals(count(output, "==> on"), 1);
    const again = await s.hup();
    assertEquals(count(again.output, "restarting hup"), 0);
  }));

Deno.test("a failed pull warns, keeps local changes and continues", () =>
  sandbox(async (s) => {
    await commitToRemote(s);
    const mod = join(s.repo, "hup", "mod.ts");
    await Deno.writeTextFile(mod, "\n// local change\n", { append: true });
    const { code, output } = await s.hup();
    assertEquals(code, 0, output);
    assertStringIncludes(output, "warning: dotfiles not updated");
    assertEquals(s.ran(), ["on"]);
    assert((await Deno.readTextFile(mod)).endsWith("// local change\n"));
  }));

Deno.test("without an upstream the pull is skipped", () =>
  sandbox(async (s) => {
    await s.git(s.repo, "branch", "--unset-upstream");
    const { code, output } = await s.hup();
    assertEquals(code, 0, output);
    assert(!output.includes("dotfiles not updated"), output);
  }));

Deno.test("--yes keeps an existing config folder", () =>
  sandbox(async ({ hup, dir }) => {
    const alacritty = join(dir, "home", ".config", "alacritty");
    await Deno.mkdir(alacritty);
    const { code, output } = await hup("install", "alacritty", "--yes");
    assertEquals(code, 0, output);
    assertStringIncludes(output, "skipped: alacritty config");
    assert(!(await Deno.lstat(alacritty)).isSymlink);
  }));

Deno.test("git-config only fills in what is missing", () =>
  sandbox(async ({ hup, dir }) => {
    const gitconfig = join(dir, "home", ".gitconfig");
    await Deno.writeTextFile(gitconfig, "[user]\n  name = Someone Else\n");
    assertEquals((await hup("install", "git-config")).code, 0);
    const text = await Deno.readTextFile(gitconfig);
    assertStringIncludes(text, "Someone Else");
    assertStringIncludes(text, "email = ");
  }));

Deno.test("--yes on a new device leaves ai and remote off", () =>
  sandbox(async ({ hup, configPath }) => {
    await Deno.remove(configPath);
    assertEquals((await hup("config", "--yes")).code, 0);
    const config = JSON.parse(await Deno.readTextFile(configPath));
    assertEquals(
      config.profiles.filter((n: string) => n !== "desktop"),
      ["terminal", "languages", "ide"],
    );
    assertEquals([config.enabled, config.disabled], [[], []]);
  }));

Deno.test("system-upgrade lists updates and never upgrades unasked", () =>
  sandbox(async ({ hup, dir }) => {
    const bin = join(dir, "home", ".local", "bin");
    const log = join(dir, "sudo.log");
    const stub = (name: string, script: string) =>
      Deno.writeTextFile(join(bin, name), `#!/bin/sh\n${script}\n`, {
        mode: 0o755,
      });
    await stub("sudo", `echo "$@" >> ${log}`);
    await stub("fakeroot", "exit 1");
    await stub("checkupdates", "echo 'linux 7.3-1 -> 7.4-1'");

    const unasked = await hup("install", "system-upgrade");
    assertEquals(unasked.code, 0, unasked.output);
    assertStringIncludes(unasked.output, "linux  7.3-1 -> 7.4-1");
    assertStringIncludes(unasked.output, "skipped: cannot ask");
    assert(!(await exists(log)));

    assertEquals((await hup("install", "system-upgrade", "--yes")).code, 0);
    assertEquals(await Deno.readTextFile(log), "pacman -Syu --noconfirm\n");

    await stub("checkupdates", "exit 2");
    const none = await hup("install", "system-upgrade");
    assertStringIncludes(none.output, "skip: system-upgrade is up to date");

    await stub("checkupdates", "exit 1");
    assertEquals((await hup("install", "system-upgrade")).code, 1);
  }));

Deno.test("hup install takes a profile", () =>
  sandbox(async ({ hup, dir }) => {
    const { code, output } = await hup("install", "desktop");
    assertEquals(code, 0, output);
    const link = join(dir, "home", ".config", "alacritty");
    assert((await Deno.lstat(link)).isSymlink);
    const list = join(dir, "home", ".config", "xdg-terminals.list");
    assertEquals(await Deno.readTextFile(list), "Alacritty.desktop\n");
  }));

Deno.test("hup enable saves and installs only what it names", () =>
  sandbox(async ({ hup, ran, configPath }) => {
    const read = async () => JSON.parse(await Deno.readTextFile(configPath));
    const { code, output } = await hup("enable", "off", "desktop");
    assertEquals(code, 0, output);
    assertEquals(await read(), {
      profiles: ["desktop"],
      enabled: ["on", "off"],
      disabled: [],
    });
    assertEquals(ran(), ["off"]);
    assertStringIncludes(output, "skip: nerd-font is up to date");
    assertEquals((await hup("disable", "desktop", "on")).code, 0);
    assertEquals((await read()).enabled, ["off"]);

    const before = await read();
    for (const name of ["nonsense", "tool", "push-guard", "cargo-binstall"]) {
      const { code, output } = await hup("enable", "rg", name);
      assertEquals(code, 1);
      assertStringIncludes(output, `Cannot enable: ${name}`);
    }
    assertEquals(await read(), before);
    assertEquals(ran(), ["off"]);
  }));

Deno.test("hup enable works on a new device, disable does not", () =>
  sandbox(async ({ hup, configPath }) => {
    await Deno.remove(configPath);
    assertEquals((await hup("disable", "ai")).code, 1);
    assertEquals((await hup("enable", "desktop")).code, 0);
    const config = JSON.parse(await Deno.readTextFile(configPath));
    assertEquals(config.profiles, ["desktop"]);
  }));

Deno.test("hup reset follows rewritten history and keeps a backup", () =>
  sandbox(async (s) => {
    const show = async (...args: string[]) => {
      const { stdout } = await new Deno.Command("git", {
        args: ["-C", s.repo, ...args],
      }).output();
      return new TextDecoder().decode(stdout).trim();
    };
    const old = await show("rev-parse", "HEAD");
    await commitToRemote(s);
    await s.git(join(s.dir, "remote"), "reset", "-q", "--soft", old);
    await s.git(join(s.dir, "remote"), "commit", "--amend", "-qm", "squashed");
    const mod = join(s.repo, "hup", "mod.ts");
    const original = await Deno.readTextFile(mod);
    await Deno.writeTextFile(mod, original + "// mine\n");

    assertStringIncludes((await s.hup()).output, 'Run "hup reset"');

    // cannot ask without a terminal, so it must not touch anything
    await s.hup("reset");
    assertEquals(await show("rev-parse", "HEAD"), old);
    assertEquals(await Deno.readTextFile(mod), original + "// mine\n");

    const { code, output } = await s.hup("reset", "--yes");
    assertEquals(code, 0, output);
    assertEquals(await show("log", "-1", "--format=%s"), "squashed");
    assertEquals(await show("status", "--short"), "");
    const backup = await show("branch", "--list", "hup-backup-*");
    assertEquals(await show("rev-parse", backup), old);
    assertStringIncludes(await show("stash", "show", "-p"), "+// mine");

    const again = await s.hup("reset");
    assertEquals(again.code, 0, again.output);
    assertEquals(await show("branch", "--list", "hup-backup-*"), backup);
  }));
