import { dirname, join } from "@std/path";
import {
  $,
  capture,
  fetchOk,
  HOME,
  installSystem,
  isArch,
  type Item,
  readText,
  which,
  withArchive,
} from "./core.ts";

async function writeText(path: string, text: string): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, text);
}

// also set by the distros based on it: Zorin OS 17 and Pop!_OS 22.04
const IS_UBUNTU_22 = /^UBUNTU_CODENAME=jammy$/m.test(
  await readText("/etc/os-release"),
);

const DESKTOP_FILE = "Alacritty.desktop";

async function alacrittyVersion(): Promise<string | undefined> {
  if (!(await which("alacritty"))) return undefined;
  return (await capture("alacritty", ["--version"])).match(/\d+\.\d+\.\d+/)
    ?.[0];
}

/** `cargo install` only installs the binary, so add what the app menu needs. */
async function addToAppMenu(): Promise<void> {
  const repo =
    `https://raw.githubusercontent.com/alacritty/alacritty/v${await alacrittyVersion()}/extra`;
  const share = join(HOME, ".local", "share");
  const entry = await (await fetchOk(`${repo}/linux/${DESKTOP_FILE}`)).text();
  const icon = await (await fetchOk(`${repo}/logo/alacritty-term.svg`)).text();
  // desktops do not have ~/.cargo/bin on their PATH
  await writeText(
    join(share, "applications", DESKTOP_FILE),
    entry.replace(/Exec=alacritty/g, `Exec=${await which("alacritty")}`),
  );
  await writeText(
    join(share, "icons", "hicolor", "scalable", "apps", "Alacritty.svg"),
    icon,
  );
}

const alacritty: Item = {
  name: "alacritty",
  description: "the terminal",
  config: "alacritty",
  dependsOn: IS_UBUNTU_22 ? ["rust"] : [],
  check: async () => {
    const version = await alacrittyVersion();
    const [major, minor] = (version ?? "0.0").split(".").map(Number);
    // older versions cannot read a TOML config
    return { upToDate: major > 0 || minor >= 13, installed: version };
  },
  ensure: async () => {
    if (!IS_UBUNTU_22) return await installSystem(["alacritty"]);
    await installSystem([
      "build-essential",
      "cmake",
      "libfontconfig1-dev",
      "libfreetype6-dev",
      "libxcb-xfixes0-dev",
      "libxkbcommon-dev",
      "pkg-config",
      "python3",
    ]);
    await $`cargo install --locked alacritty`;
    await addToAppMenu();
  },
};

const FONT = "FiraCode Nerd Font Mono";
const FONT_DIR = join(HOME, ".local", "share", "fonts", "FiraCodeNerdFont");

const nerdFont: Item = {
  name: "nerd-font",
  description: "FiraCode with icons",
  check: async () => ({
    upToDate: (await capture("fc-list", [":", "family"])).includes(FONT),
  }),
  ensure: async () => {
    if (await isArch()) {
      return await installSystem(["fontconfig", "ttf-firacode-nerd"]);
    }
    await installSystem(["fontconfig", "xz-utils"]);
    await withArchive(
      "https://github.com/ryanoasis/nerd-fonts/releases/latest/download/FiraCode.tar.xz",
      async (dir) => {
        await Deno.mkdir(FONT_DIR, { recursive: true });
        for await (const { name } of Deno.readDir(dir)) {
          if (!name.startsWith("FiraCodeNerdFontMono-")) continue;
          await Deno.copyFile(join(dir, name), join(FONT_DIR, name));
        }
      },
    );
    await $`fc-cache -f ${FONT_DIR}`;
  },
};

/** One place where a desktop looks up its default terminal. */
type TerminalSetting = {
  applies: () => Promise<boolean>;
  isSet: (path: string) => Promise<boolean>;
  set: (path: string) => Promise<void>;
};

const ALTERNATIVE = "x-terminal-emulator";

// GNOME on Ubuntu up to 24.04, and Zorin OS
const alternatives: TerminalSetting = {
  applies: async () => Boolean(await which("update-alternatives")),
  isSet: async (path) =>
    await capture("readlink", [`/etc/alternatives/${ALTERNATIVE}`]) === path,
  set: async (path) => {
    const known = await capture("update-alternatives", ["--list", ALTERNATIVE]);
    if (!known.split("\n").includes(path)) {
      await $`sudo update-alternatives --install /usr/bin/${ALTERNATIVE} ${ALTERNATIVE} ${path} 20`;
    }
    await $`sudo update-alternatives --set ${ALTERNATIVE} ${path}`;
  },
};

const XDG_LIST = join(HOME, ".config", "xdg-terminals.list");

export function putFirst(list: string, line: string): string {
  const rest = list.split("\n").filter((l) => l.trim() && l.trim() !== line);
  return [line, ...rest].join("\n") + "\n";
}

async function missingXdgTerminalExec(): Promise<boolean> {
  return await isArch() && !(await which("xdg-terminal-exec"));
}

// GNOME on Arch and on Ubuntu from 25.04
const xdgTerminalExec: TerminalSetting = {
  applies: () => Promise.resolve(true),
  isSet: async () => {
    if (await missingXdgTerminalExec()) return false;
    const list = await readText(XDG_LIST);
    return list === putFirst(list, DESKTOP_FILE);
  },
  set: async () => {
    if (await missingXdgTerminalExec()) {
      await installSystem(["xdg-terminal-exec"]);
    }
    await writeText(
      XDG_LIST,
      putFirst(await readText(XDG_LIST), DESKTOP_FILE),
    );
  },
};

const COSMIC_ACTIONS = join(
  ...[HOME, ".config", "cosmic", "com.system76.CosmicSettings.Shortcuts"],
  ...["v1", "system_actions"],
);

/** Sets the terminal in COSMIC's map of system actions, keeping the others. */
export function setCosmicTerminal(actions: string, path: string): string {
  const entry = `Terminal: "${path}"`;
  if (!actions.trim()) return `{\n    ${entry},\n}\n`;
  const existing = /^(\s*\{?\s*)Terminal\s*:\s*"(?:[^"\\]|\\.)*"/m;
  if (existing.test(actions)) {
    return actions.replace(existing, (_, before) => before + entry);
  }
  if (!actions.includes("{")) {
    throw new Error(`unexpected content in ${COSMIC_ACTIONS}`);
  }
  return actions.replace("{", () => `{\n    ${entry},`);
}

// writes the same as Default Applications in COSMIC's settings
const cosmic: TerminalSetting = {
  applies: async () => Boolean(await which("cosmic-comp")),
  isSet: async (path) => {
    const actions = await readText(COSMIC_ACTIONS);
    return Boolean(actions) && actions === setCosmicTerminal(actions, path);
  },
  set: async (path) => {
    const actions = await readText(COSMIC_ACTIONS);
    await writeText(COSMIC_ACTIONS, setCosmicTerminal(actions, path));
    await $`xdg-mime default ${DESKTOP_FILE} x-scheme-handler/terminal application/x-terminal-emulator`;
  },
};

async function unsetTerminalSettings(path: string): Promise<TerminalSetting[]> {
  const unset: TerminalSetting[] = [];
  for (const setting of [alternatives, xdgTerminalExec, cosmic]) {
    if (await setting.applies() && !(await setting.isSet(path))) {
      unset.push(setting);
    }
  }
  return unset;
}

const defaultTerminal: Item = {
  name: "default-terminal",
  description: "opens Alacritty by default",
  dependsOn: ["alacritty"],
  check: async () => {
    const path = await which("alacritty");
    return {
      upToDate: Boolean(path) && !(await unsetTerminalSettings(path!)).length,
    };
  },
  ensure: async () => {
    const path = await which("alacritty");
    if (!path) throw new Error("alacritty not found on PATH");
    for (const setting of await unsetTerminalSettings(path)) {
      await setting.set(path);
    }
  },
};

export const desktop: Item[] = [alacritty, nerdFont, defaultTerminal];
