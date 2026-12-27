import { dirname, join } from "@std/path";
import { errorMessage, HOME, type Item } from "./core.ts";
import { profileItems, profiles } from "./profiles.ts";

export const CONFIG_PATH = join(HOME, ".config", "hup", "config.json");

// prevents leaks, so it cannot be turned off
const ALWAYS_ON = ["push-guard"];

export type Config = {
  profiles: string[];
  /** exceptions to the chosen profiles */
  enabled: string[];
  /** also holds private profiles that were turned down */
  disabled: string[];
};

type OldConfig = {
  packages?: Record<string, { enabled?: boolean }>;
  setup?: Record<string, boolean>;
};

function convertOldConfig({ packages = {}, setup = {} }: OldConfig): Config {
  const enabled = Object.keys(packages)
    .filter((n) => packages[n].enabled && n !== "nix") // no longer exists
    .map((n) => n === "apt-packages" ? "system-packages" : n);
  // always ran, but was never stored
  if (enabled.length) enabled.push("cargo-tools");
  enabled.push(...Object.keys(setup).filter((n) => setup[n]));
  return { profiles: [], enabled: [...new Set(enabled)], disabled: [] };
}

function parseConfig(text: string): Config | undefined {
  const data = JSON.parse(text);
  const isObject = (v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(data)) throw new Error("expected an object");
  const keys = ["profiles", "enabled", "disabled"] as const;
  if (keys.some((k) => k in data)) {
    const config: Config = { profiles: [], enabled: [], disabled: [] };
    for (const key of keys) {
      const names = data[key] ?? [];
      if (
        !Array.isArray(names) || names.some((n) => typeof n !== "string")
      ) {
        throw new Error(`"${key}" must be a list of names`);
      }
      config[key] = names;
    }
    return config;
  }
  if (!Object.keys(data).length) return undefined;
  const { packages = {}, setup = {} } = data;
  if (
    (!data.packages && !data.setup) || !isObject(packages) ||
    !isObject(setup) || !Object.values(packages).every(isObject)
  ) {
    throw new Error('expected { "profiles": [...] }');
  }
  return convertOldConfig(data);
}

/** Returns undefined when this device has no config yet. */
export async function loadConfig(
  path = CONFIG_PATH,
): Promise<Config | undefined> {
  let text: string;
  try {
    text = await Deno.readTextFile(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return undefined;
    throw e;
  }
  try {
    return parseConfig(text);
  } catch (e) {
    throw new Error(`invalid config ${path}: ${errorMessage(e)}`);
  }
}

export async function saveConfig(
  config: Config,
  path = CONFIG_PATH,
): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(config, null, 2) + "\n");
}

export function isEnabled(item: Item, config: Config): boolean {
  if (item.onDemand) return false;
  if (ALWAYS_ON.includes(item.name)) return true;
  if (config.disabled.includes(item.name)) return false;
  return config.enabled.includes(item.name) ||
    profileItems(config.profiles).has(item.name);
}

/** Items in no profile that are only there because others depend on them. */
export function helpers(items: Item[]): Item[] {
  const inProfile = profileItems(profiles.map((p) => p.name));
  return items.filter((i) =>
    !inProfile.has(i.name) && items.some((o) => o.dependsOn?.includes(i.name))
  );
}

/** Items that can be turned on and off. */
export function selectable(items: Item[]): Item[] {
  const hidden = helpers(items);
  return items.filter((i) =>
    !i.onDemand && !ALWAYS_ON.includes(i.name) && !hidden.includes(i)
  );
}

/** Builds a config from the chosen profiles and the items that should be on. */
export function configFrom(
  chosen: string[],
  on: Set<string>,
  items: Item[],
  current?: Config,
): Config {
  const inProfile = profileItems(chosen);
  const names = selectable(items).map((i) => i.name);
  // names that are only missing right now, such as private items
  const missing = (list: string[] = []) =>
    list.filter((n) => !items.some((i) => i.name === n));
  return {
    profiles: chosen,
    enabled: [
      ...names.filter((n) => on.has(n) && !inProfile.has(n)),
      ...missing(current?.enabled),
    ],
    disabled: [
      ...names.filter((n) => !on.has(n) && inProfile.has(n)),
      ...new Set(missing(current?.disabled).filter((n) => !chosen.includes(n))),
    ],
  };
}

/** Turns profiles and single items on or off. */
export function toggle(
  names: string[],
  turnOn: boolean,
  items: Item[],
  current: Config,
): Config {
  const isProfile = (name: string) => profiles.some((p) => p.name === name);
  const chosen = current.profiles.filter((n) => !names.includes(n));
  if (turnOn) chosen.push(...new Set(names.filter(isProfile)));
  const draft = { ...current, profiles: chosen };
  const on = new Set(
    selectable(items).filter((i) => isEnabled(i, draft)).map((i) => i.name),
  );
  for (const name of names.filter((n) => !isProfile(n))) {
    if (turnOn) on.add(name);
    else on.delete(name);
  }
  const declined = turnOn ? [] : privateProfiles(names);
  return configFrom(chosen, on, items, {
    ...current,
    disabled: [...current.disabled, ...declined],
  });
}

/** Names of the private profiles, optionally only those in `names`. */
export function privateProfiles(names?: string[]): string[] {
  return profiles.filter((p) => p.private).map((p) => p.name)
    .filter((n) => !names || names.includes(n));
}

export function unknownNames(items: Item[], config: Config): string[] {
  return [
    ...config.profiles.filter((n) => !profiles.some((p) => p.name === n)),
    ...config.enabled.filter((n) =>
      !items.some((i) => i.name === n && !i.onDemand)
    ),
  ];
}
