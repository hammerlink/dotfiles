import {
  $,
  ASSUME_YES,
  installSystem,
  isArch,
  type Item,
  which,
} from "./core.ts";

export type Upgrade = { name: string; from?: string; to: string };

/** Reads the output of a simulated apt-get upgrade. */
export function parseApt(output: string): Upgrade[] {
  return [...output.matchAll(/^Inst (\S+)(?: \[([^\]]+)\])? \((\S+)/gm)]
    .map(([, name, from, to]) => ({ name, from, to }));
}

/** Reads the output of checkupdates. */
export function parsePacman(output: string): Upgrade[] {
  return [...output.matchAll(/^(\S+) (\S+) -> (\S+)$/gm)]
    .map(([, name, from, to]) => ({ name, from, to }));
}

export function formatUpgrades(upgrades: Upgrade[]): string {
  const rows = upgrades.map((u) => [u.name, u.from ?? "(new)", u.to]);
  const width = (i: number) => Math.max(...rows.map((r) => r[i].length));
  const [name, from] = [width(0), width(1)];
  return rows
    .map((r) => `  ${r[0].padEnd(name)}  ${r[1].padEnd(from)} -> ${r[2]}`)
    .join("\n");
}

async function refresh(): Promise<void> {
  if (!(await isArch())) {
    await $`sudo apt-get update -q`;
    return;
  }
  // syncs a copy: `pacman -Sy` without upgrading risks a partial upgrade
  if (!(await which("checkupdates")) || !(await which("fakeroot"))) {
    await installSystem(["pacman-contrib", "fakeroot"]);
  }
  // exits with 2 when there are no updates
  await $`checkupdates --nocolor`.noThrow(2).quiet("stdout");
}

async function pending(): Promise<Upgrade[]> {
  if (await isArch()) {
    return parsePacman(
      await $`checkupdates --nocolor --nosync`.noThrow(2).text(),
    );
  }
  return parseApt(await $`apt-get -s upgrade --with-new-pkgs`.text());
}

async function upgrade(): Promise<void> {
  if (await isArch()) {
    await $`sudo pacman -Syu --noconfirm`;
    return;
  }
  // nobody is there to answer questions about changed config files
  const keepConfigs = ASSUME_YES
    ? ["-o", "Dpkg::Options::=--force-confdef"]
      .concat("-o", "Dpkg::Options::=--force-confold")
    : [];
  await $`sudo apt-get upgrade --with-new-pkgs -y ${keepConfigs}`;
}

const systemUpgrade: Item = {
  name: "system-upgrade",
  description: "updates from apt or pacman, asks first",
  check: async () => {
    await refresh();
    return { upToDate: !(await pending()).length };
  },
  ensure: async () => {
    const upgrades = await pending();
    console.log(formatUpgrades(upgrades));
    if (!ASSUME_YES) {
      if (!Deno.stdin.isTerminal()) {
        console.log("skipped: cannot ask without a terminal");
        return;
      }
      const ok = await $.confirm({
        message: `Upgrade these ${upgrades.length} packages?`,
        default: true,
      });
      if (!ok) {
        console.log("skipped: system-upgrade");
        return;
      }
    }
    await upgrade();
  },
};

export const system: Item[] = [systemUpgrade];
