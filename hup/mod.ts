#!/usr/bin/env -S deno run --allow-all

import { join } from "@std/path";
import { crates } from "./cargo.ts";
import { claude } from "./claude.ts";
import {
  type Config,
  CONFIG_PATH,
  configFrom,
  helpers,
  isEnabled,
  loadConfig,
  privateProfiles,
  saveConfig,
  selectable,
  toggle,
  unknownNames,
} from "./config.ts";
import {
  $,
  ASSUME_YES,
  DOTFILES_CONFIG,
  errorMessage,
  HOME,
  type Item,
  multiSelectNames,
  REPO_ROOT,
  symlinkState,
} from "./core.ts";
import { desktop } from "./desktop.ts";
import { packages } from "./packages.ts";
import { loadPrivate, syncPrivate } from "./private.ts";
import { profileItems, profiles } from "./profiles.ts";
import { pullAndRestart, resetToRemote } from "./pull.ts";
import { runItems } from "./run.ts";
import { setups } from "./setup.ts";
import { system } from "./system.ts";

const HELP = `hup — hammer update
Keep your desired packages and machine setup in sync on this machine.

Usage:
  hup                     Pull the dotfiles, then sync everything enabled
  hup install <name>...   Install or update specific items or profiles once
  hup enable <name>...    Turn profiles or items on, and install them now
  hup disable <name>...   Turn profiles or items off, without uninstalling
  hup <tool>              Run an on-demand tool
  hup list                List profiles, items and tools
  hup config              Choose profiles and single items for this machine
  hup reset               Make the dotfiles match the remote, after a backup
  hup --yes, -y           Accept the default selections instead of prompting
  hup --help, -h          Show this help

Config: ${CONFIG_PATH}`;

const COMMANDS = ["install", "enable", "disable", "list", "config", "reset"];

function fail(message: string): never {
  console.error(message);
  Deno.exit(1);
}

async function loadItems(): Promise<Item[]> {
  const items = [
    ...system,
    ...packages,
    ...crates,
    ...desktop,
    ...claude,
    ...setups,
  ];
  const loaded = await loadPrivate();
  for (const profile of loaded.profiles) {
    if ([...items, ...profiles].some((i) => i.name === profile.name)) {
      console.warn(
        `warning: private profile ignored, name taken: ${profile.name}`,
      );
    } else profiles.push({ ...profile, private: true });
  }
  const extra: Item[] = [];
  for (const item of loaded.items) {
    const taken = [...items, ...extra, ...profiles].some((i) =>
      i.name === item.name
    ) ||
      (item.onDemand && COMMANDS.includes(item.name));
    if (taken) {
      console.warn(`warning: private item ignored, name taken: ${item.name}`);
    } else extra.push(item);
  }
  return [...extra, ...items];
}

function label({ name, description }: { name: string; description?: string }) {
  return description ? `${name} (${description})` : name;
}

async function selectItems(items: Item[], current?: Config): Promise<Config> {
  const chosen = [
    ...await multiSelectNames(
      "What is this machine for?",
      profiles.map((p) => ({
        name: p.name,
        label: label(p),
        selected: current
          ? current.profiles.includes(p.name)
          : p.preselected() && !(ASSUME_YES && p.private),
      })),
    ),
    // private profiles can be missing right now
    ...(current?.profiles ?? []).filter((n) =>
      !profiles.some((p) => p.name === n)
    ),
  ];
  const draft = { enabled: [], disabled: [], ...current, profiles: chosen };
  const on = await multiSelectNames(
    "Change single items if needed:",
    selectable(items).map((i) => ({
      name: i.name,
      label: label(i),
      selected: isEnabled(i, draft),
    })),
  );
  const declined = ASSUME_YES
    ? []
    : privateProfiles().filter((n) => !chosen.includes(n));
  const config = configFrom(chosen, on, items, {
    ...draft,
    disabled: [...draft.disabled, ...declined],
  });
  await saveConfig(config);
  console.log(`Saved config to ${CONFIG_PATH}`);
  return config;
}

async function run(selected: Item[], all: Item[]): Promise<never> {
  const failed = await runItems(selected, all);
  if (failed.length) fail(`\nFailed: ${failed.join(", ")}`);
  console.log("\nDone.");
  Deno.exit(0);
}

async function askNewProfiles(items: Item[], config: Config): Promise<Config> {
  for (const profile of profiles.filter((p) => p.private)) {
    const { name } = profile;
    if ([...config.profiles, ...config.disabled].includes(name)) continue;
    // without someone to answer, the question stays open
    if (ASSUME_YES || !Deno.stdin.isTerminal()) continue;
    const turnOn = await $.confirm({
      message: `New profile found: ${label(profile)}. Turn it on?`,
      default: profile.preselected(),
    });
    config = toggle([name], turnOn, items, config);
  }
  return config;
}

async function sync(): Promise<void> {
  await pullAndRestart(REPO_ROOT);
  let config = await loadConfig();
  // before loading, so a fresh machine gets its private items on the first run
  await syncPrivate();
  const items = await loadItems();

  if (config) {
    config = await askNewProfiles(items, config);
    // also rewrites the old format
    await saveConfig(config);
    for (const name of unknownNames(items, config)) {
      console.warn(`warning: unknown item in config: ${name}`);
    }
  } else {
    console.log("No config found, setting up...\n");
    config = await selectItems(items);
  }

  const unused = profiles.map((p) => p.name)
    .filter((n) => !config.profiles.includes(n));
  if (unused.length) {
    console.log(
      `Profiles not used here: ${unused.join(", ")} (change with "hup config")`,
    );
  }
  await run(items.filter((i) => isEnabled(i, config)), items);
}

async function install(names: string[]): Promise<void> {
  if (!names.length) fail("Usage: hup install <name>...");
  const items = await loadItems();
  const wanted = names.flatMap((name) => {
    const inProfile = [...profileItems([name])];
    return inProfile.length ? inProfile : [name];
  });
  const selected = [...new Set(wanted)].map((name) => {
    const item = items.find((i) => i.name === name);
    if (!item) {
      fail(`Unknown item: ${name}\nRun "hup list" to see what is available.`);
    }
    if (item.onDemand) {
      fail(`${name} is a tool, run it with "hup ${name}"`);
    }
    return item;
  });
  await run(selected, items);
}

async function setEnabled(names: string[], turnOn: boolean): Promise<void> {
  const command = turnOn ? "enable" : "disable";
  if (!names.length) fail(`Usage: hup ${command} <name>...`);
  const current = await loadConfig();
  if (!current && !turnOn) fail('Nothing is enabled yet, run "hup config"');
  const items = await loadItems();
  const known = [...profiles, ...selectable(items)].map((i) => i.name);
  const wrong = names.filter((n) => !known.includes(n));
  if (wrong.length) {
    fail(
      `Cannot ${command}: ${
        wrong.join(", ")
      }\nRun "hup list" to see what is available.`,
    );
  }
  const empty = { profiles: [], enabled: [], disabled: [] };
  const config = toggle(names, turnOn, items, current ?? empty);
  await saveConfig(config);
  console.log(`${turnOn ? "Enabled" : "Disabled"}: ${names.join(", ")}`);
  if (!turnOn) return;
  const wanted = new Set([...names, ...profileItems(names)]);
  await run(
    items.filter((i) => wanted.has(i.name) && isEnabled(i, config)),
    items,
  );
}

async function describe(item: Item, config: Config): Promise<string> {
  const mark = isEnabled(item, config) ? "x" : " ";
  if (!item.config) return `  [${mark}] ${label(item)}`;
  const state = await symlinkState(
    join(DOTFILES_CONFIG, item.config),
    join(HOME, ".config", item.config),
  );
  const link = state === "linked" ? "linked" : "not linked";
  return `  [${mark}] ${label(item)} [${link}]`;
}

async function list(): Promise<void> {
  const config = await loadConfig() ??
    { profiles: [], enabled: [], disabled: [] };
  const items = await loadItems();
  for (const { name, description, items: names } of profiles) {
    const state = config.profiles.includes(name) ? "on" : "off";
    console.log(`${name}: ${state} (${description})`);
    for (const item of items.filter((i) => names.includes(i.name))) {
      console.log(await describe(item, config));
    }
  }
  const inProfile = profileItems(profiles.map((p) => p.name));
  const needed = helpers(items);
  console.log("In no profile:");
  for (const item of items) {
    if (item.onDemand || inProfile.has(item.name) || needed.includes(item)) {
      continue;
    }
    console.log(await describe(item, config));
  }
  console.log("Installed when needed:");
  for (const item of needed) console.log(`  ${label(item)}`);
  const tools = items.filter((i) => i.onDemand);
  if (tools.length) console.log("On demand:");
  for (const tool of tools) console.log(`  hup ${label(tool)}`);
}

async function runTool(name: string, rest: string[]): Promise<void> {
  const items = await loadItems();
  const item = items.find((i) => i.name === name);
  if (item?.onDemand) {
    if (rest.length) fail(`hup ${name} takes no arguments`);
    await run([item], items);
  }
  const installable = item || profiles.some((p) => p.name === name);
  const hint = installable ? `\nDid you mean "hup install ${name}"?` : "";
  fail(`Unknown command: ${name}${hint}\n\n${HELP}`);
}

async function main(): Promise<void> {
  const args = Deno.args.filter((a) => a !== "--yes" && a !== "-y");
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  const [cmd, ...rest] = args;
  if (!cmd) return await sync();
  if (cmd === "install") return await install(rest);
  if (cmd === "enable" || cmd === "disable") {
    return await setEnabled(rest, cmd === "enable");
  }
  if (!["list", "config", "reset"].includes(cmd)) {
    return await runTool(cmd, rest);
  }
  if (rest.length) fail(`hup ${cmd} takes no arguments\n\n${HELP}`);
  if (cmd === "list") return await list();
  if (cmd === "reset") return await resetToRemote(REPO_ROOT);
  await selectItems(await loadItems(), await loadConfig());
}

try {
  await main();
} catch (e) {
  fail(`error: ${errorMessage(e)}`);
}
