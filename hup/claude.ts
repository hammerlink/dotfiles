import { join } from "@std/path";
import {
  DOTFILES_CONFIG,
  HOME,
  installSystem,
  type Item,
  readText,
  which,
} from "./core.ts";

const SHARED = join(DOTFILES_CONFIG, "claude", "settings.json");
const SETTINGS = join(HOME, ".claude", "settings.json");

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isObject(value: Json): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Adds what is missing; settings this machine already has are kept. */
export function addSettings(current: Json, shared: Json): Json {
  if (Array.isArray(current) && Array.isArray(shared)) {
    const known = new Set(current.map((v) => JSON.stringify(v)));
    return [...current, ...shared.filter((v) => !known.has(JSON.stringify(v)))];
  }
  if (!isObject(current) || !isObject(shared)) return current;
  const merged = { ...current };
  for (const [key, value] of Object.entries(shared)) {
    merged[key] = key in current ? addSettings(current[key], value) : value;
  }
  return merged;
}

async function readSettings(): Promise<{ current: Json; merged: Json }> {
  const current = JSON.parse(await readText(SETTINGS) || "{}");
  const shared = JSON.parse(await Deno.readTextFile(SHARED));
  return { current, merged: addSettings(current, shared) };
}

// a link would not work: Claude Code writes its own settings to this file
const claudeSettings: Item = {
  name: "claude-settings",
  description: "stops Claude Code from pushing with Git",
  check: async () => {
    const { current, merged } = await readSettings();
    return {
      upToDate: JSON.stringify(current) === JSON.stringify(merged) &&
        Boolean(await which("jq")),
    };
  },
  ensure: async () => {
    // the hook needs it
    if (!(await which("jq"))) await installSystem(["jq"]);
    const { merged } = await readSettings();
    await Deno.mkdir(join(HOME, ".claude"), { recursive: true });
    await Deno.writeTextFile(SETTINGS, JSON.stringify(merged, null, 2) + "\n");
  },
};

export const claude: Item[] = [claudeSettings];
