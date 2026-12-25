import { join } from "@std/path";
import {
  type CheckResult,
  DOTFILES_CONFIG,
  ensureSymlink,
  errorMessage,
  HOME,
  type Item,
} from "./core.ts";

async function check(item: Item): Promise<CheckResult> {
  if (!item.check) return { upToDate: !item.ensure };
  try {
    return await item.check();
  } catch (e) {
    throw new Error(`check failed: ${errorMessage(e)}`);
  }
}

/** Links configs, then brings the selected items up to date. Returns the names that failed. */
export async function runItems(
  selected: Item[],
  all: Item[],
): Promise<string[]> {
  const byName = new Map(all.map((i) => [i.name, i]));
  const succeeded = new Map<string, boolean>();

  async function attempt(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      return true;
    } catch (e) {
      console.error(`error: ${name}: ${errorMessage(e)}`);
      succeeded.set(name, false);
      return false;
    }
  }

  async function bringUpToDate(item: Item, path: string[]): Promise<void> {
    const { upToDate, installed, latest } = await check(item);
    if (upToDate) {
      if (item.check) {
        const version = installed ? ` (${installed})` : "";
        console.log(`skip: ${item.name} is up to date${version}`);
      }
      return;
    }
    for (const name of item.dependsOn ?? []) {
      if (path.includes(name)) {
        throw new Error(`dependency cycle: ${[...path, name].join(" -> ")}`);
      }
      const dependency = byName.get(name);
      if (!dependency) throw new Error(`unknown dependency: ${name}`);
      if (!(await run(dependency, path))) {
        throw new Error(`dependency ${name} failed`);
      }
    }
    const versions = installed && latest ? `: ${installed} -> ${latest}` : "";
    console.log(`==> ${item.name}${versions}`);
    await item.ensure?.();
  }

  async function run(item: Item, path: string[] = []): Promise<boolean> {
    const { name } = item;
    const known = succeeded.get(name);
    if (known !== undefined) return known;
    const ok = await attempt(name, () => bringUpToDate(item, [...path, name]));
    succeeded.set(name, ok);
    return ok;
  }

  // link first: installers create files in ~/.config that would block linking
  for (const { name, config } of selected) {
    if (!config) continue;
    await attempt(name, async () => {
      await ensureSymlink(
        join(DOTFILES_CONFIG, config),
        join(HOME, ".config", config),
        `${name} config`,
      );
    });
  }
  for (const item of selected) await run(item);

  return [...succeeded].filter(([, ok]) => !ok).map(([name]) => name);
}
