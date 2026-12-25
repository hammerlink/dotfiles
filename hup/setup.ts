import { join } from "@std/path";
import {
  $,
  ASSUME_YES,
  capture,
  ensureSymlink,
  exists,
  fetchOk,
  HOME,
  installSystem,
  isArch,
  type Item,
  readText,
  REPO_ROOT,
  symlinkState,
  which,
} from "./core.ts";

const GIT_EMAIL = "hendrik.hamerlinck@hammernet.be";
const GIT_NAME = "Hendrik Hamerlinck";
const GITHUB_USER = "hammerlink";

const SKILLS_SRC = join(REPO_ROOT, ".agents", "skills");
const SKILLS_DEST = join(HOME, ".agents", "skills");

const SSH_DIR = join(HOME, ".ssh");
const AUTHORIZED_KEYS = join(SSH_DIR, "authorized_keys");

async function missingGithubKeys(): Promise<string[]> {
  const res = await fetchOk(`https://github.com/${GITHUB_USER}.keys`);
  const keys = (await res.text()).split("\n").map((l) => l.trim()).filter(
    Boolean,
  );
  if (!keys.length) throw new Error(`no public keys for ${GITHUB_USER}`);
  const present = new Set(
    (await readText(AUTHORIZED_KEYS)).split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .flatMap((l) => l.trim().split(/\s+/)),
  );
  return keys.filter((k) => !present.has(k.split(/\s+/)[1]));
}

// $SHELL stays stale until the next login after chsh
async function loginShell(): Promise<string> {
  const uid = await capture("id", ["-u"]);
  return (await capture("getent", ["passwd", uid])).split(":")[6] ?? "";
}

const sshdInstalled = () => exists("/usr/sbin/sshd");
// false in containers
const hasSystemd = () => exists("/run/systemd/system");

// Ubuntu starts it through the socket from 22.10 on; Arch calls it sshd
const SSHD_UNITS = ["ssh.socket", "ssh.service", "sshd.service"];

async function sshdStarts(): Promise<boolean> {
  if (!(await hasSystemd())) return true;
  for (const unit of SSHD_UNITS) {
    const active = await capture("systemctl", ["is-active", unit]);
    const enabled = await capture("systemctl", ["is-enabled", unit]);
    if (active === "active" && enabled === "enabled") return true;
  }
  return false;
}

const GIT_IDENTITY = { "user.email": GIT_EMAIL, "user.name": GIT_NAME };

async function missingGitIdentity(): Promise<[string, string][]> {
  const missing: [string, string][] = [];
  for (const [key, value] of Object.entries(GIT_IDENTITY)) {
    if (!(await capture("git", ["config", "--global", key]))) {
      missing.push([key, value]);
    }
  }
  return missing;
}

const gitConfig: Item = {
  name: "git-config",
  description: "your name and email for commits",
  check: async () => ({ upToDate: !(await missingGitIdentity()).length }),
  ensure: async () => {
    for (const [key, value] of await missingGitIdentity()) {
      await $`git config --global ${key} ${value}`;
    }
  },
};

const defaultShell: Item = {
  name: "default-shell",
  description: "makes fish the login shell",
  dependsOn: ["fish"],
  check: async () => {
    const fish = await which("fish");
    return { upToDate: Boolean(fish) && await loginShell() === fish };
  },
  ensure: async () => {
    const fish = await which("fish");
    if (!fish) throw new Error("fish not found on PATH");
    const shells = await Deno.readTextFile("/etc/shells");
    if (!shells.split("\n").map((s) => s.trim()).includes(fish)) {
      await $`sudo tee -a /etc/shells`.stdinText(fish + "\n").quiet("stdout");
    }
    await $`sudo chsh -s ${fish} ${await capture("id", ["-un"])}`;
  },
};

const agentSkills: Item = {
  name: "agent-skills",
  description: "links your AI agent skills",
  check: async () => ({
    upToDate: (await symlinkState(SKILLS_SRC, SKILLS_DEST)) === "linked",
  }),
  ensure: async () => {
    await ensureSymlink(SKILLS_SRC, SKILLS_DEST, "agent skills");
  },
};

const sshd: Item = {
  name: "sshd",
  description: "SSH server, opens this machine for remote login",
  check: async () => ({
    upToDate: await sshdInstalled() && await sshdStarts(),
  }),
  ensure: async () => {
    if (!(await sshdInstalled())) await installSystem(["openssh-server"]);
    // Ubuntu already starts it when installing
    if (await sshdStarts()) return;
    const unit = await isArch() ? "sshd.service" : "ssh.service";
    await $`sudo systemctl enable --now ${unit}`;
  },
};

const githubSshKeys: Item = {
  name: "github-ssh-keys",
  description: "lets your GitHub SSH keys log in here",
  check: async () => {
    if (!(await sshdInstalled())) {
      console.warn(
        'warning: no SSH server found, install it with "hup install sshd"',
      );
    }
    return { upToDate: !(await missingGithubKeys()).length };
  },
  ensure: async () => {
    const missing = await missingGithubKeys();
    const existing = await readText(AUTHORIZED_KEYS);
    const sep = existing && !existing.endsWith("\n") ? "\n" : "";
    await Deno.mkdir(SSH_DIR, { recursive: true, mode: 0o700 });
    await Deno.writeTextFile(
      AUTHORIZED_KEYS,
      sep + missing.map((k) => `${k} github:${GITHUB_USER}\n`).join(""),
      { append: true, mode: 0o600 },
    );
    // sshd ignores authorized_keys when permissions are too open
    await Deno.chmod(SSH_DIR, 0o700);
    await Deno.chmod(AUTHORIZED_KEYS, 0o600);
    console.log(`added ${missing.length} key(s) to ${AUTHORIZED_KEYS}`);
  },
};

const SSHD_OVERRIDE = "/etc/ssh/sshd_config.d/10-hup.conf";

async function writeSshdOverride(text: string): Promise<void> {
  await $`sudo tee ${SSHD_OVERRIDE}`.stdinText(text).quiet("stdout");
}

async function turnOffSshPasswords(): Promise<void> {
  await writeSshdOverride(
    "PasswordAuthentication no\nKbdInteractiveAuthentication no\n",
  );
  try {
    // sshd refuses to check its config without this folder on Ubuntu
    await $`sudo mkdir -p /run/sshd`;
    // newer versions print names in mixed case
    const active = (await $`sudo /usr/sbin/sshd -T`.text())
      .toLowerCase().split("\n");
    for (
      const line of [
        "pubkeyauthentication yes",
        "passwordauthentication no",
        "kbdinteractiveauthentication no",
      ]
    ) {
      if (!active.includes(line)) throw new Error(`sshd ignores "${line}"`);
    }
  } catch (e) {
    await $`sudo rm ${SSHD_OVERRIDE}`;
    throw e;
  }
  if (!(await hasSystemd())) return;
  const unit = await isArch() ? "sshd.service" : "ssh.service";
  await $`sudo systemctl try-reload-or-restart ${unit}`;
}

const sshPasswords: Item = {
  name: "ssh-passwords",
  description: "asks once whether to turn off SSH password login",
  // without the keys, turning off passwords would lock you out
  dependsOn: ["sshd", "github-ssh-keys"],
  // --yes leaves the question for the next run without it
  check: async () => ({ upToDate: ASSUME_YES || await exists(SSHD_OVERRIDE) }),
  ensure: async () => {
    const turnOff = await $.confirm({
      message: "Turn off SSH password login, so only your GitHub keys work?",
      default: false,
    });
    if (turnOff) await turnOffSshPasswords();
    else {
      await writeSshdOverride(
        "# hup: password login was left as it is; delete this file to be asked again\n",
      );
    }
  },
};

export const setups: Item[] = [
  gitConfig,
  defaultShell,
  agentSkills,
  sshd,
  githubSshKeys,
  sshPasswords,
];
