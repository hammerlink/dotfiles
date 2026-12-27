import { join, toFileUrl } from "@std/path";
import { exists, type Item, REPO_ROOT } from "./core.ts";
import type { Profile } from "./profiles.ts";
import { git, gitError } from "./pull.ts";

// only resolves on the home network
const PRIVATE_URL = "https://forgejo.hammernet/hendrik/dotfiles-private.git";
const PRIVATE_DIR = join(REPO_ROOT, "private");
const CERTS = join(REPO_ROOT, "certs");
const CA_FILE = join(CERTS, "hammer_root_ca.crt");

/** Moves a clone that still uses an old server name to PRIVATE_URL. */
async function migrateRemote(): Promise<void> {
  const config = (...args: string[]) =>
    git(["-C", PRIVATE_DIR, "config", "--local", ...args]);
  const old = (await config("remote.origin.url")).stdout.trim();
  const { host, pathname } = new URL(PRIVATE_URL);
  if (!old.endsWith(pathname) || !URL.canParse(old)) return;
  if (new URL(old).hostname === host) return;
  const changes = [
    ["http.sslCAInfo", CA_FILE],
    ["http.sslCAPath", CERTS],
    ["remote.origin.url", PRIVATE_URL],
  ];
  // pushing over HTTPS would need a password
  if ((await config("remote.origin.pushurl")).code !== 0) {
    changes.unshift(["remote.origin.pushurl", old]);
  }
  for (const change of changes) {
    const res = await config(...change);
    if (res.code !== 0) throw new Error(gitError(res));
  }
  console.log(`==> Private settings now come from ${host}`);
}

export async function syncPrivate(): Promise<void> {
  const cloned = await exists(join(PRIVATE_DIR, ".git"));
  if (cloned) await migrateRemote();
  // the CA proves this is the real home server, since hup runs code from it
  const res = await git(
    cloned ? ["-C", PRIVATE_DIR, "pull", "--ff-only"] : [
      "clone",
      "-c",
      `http.sslCAInfo=${CA_FILE}`,
      "-c",
      `http.sslCAPath=${CERTS}`, // replaces the system store
      PRIVATE_URL,
      PRIVATE_DIR,
    ],
  );
  if (res.code === 0) {
    if (!cloned) console.log("==> Private settings added");
    return;
  }
  console.warn(
    `warning: private settings not ${cloned ? "updated" : "added"}: ${
      gitError(res)
    }`,
  );
}

export async function loadPrivate(): Promise<
  { items: Item[]; profiles: Profile[] }
> {
  const file = join(PRIVATE_DIR, "hup.ts");
  if (!(await exists(file))) return { items: [], profiles: [] };
  const { items, setups = [], profiles = [] } = await import(
    toFileUrl(file).href
  );
  return { items: items ?? setups, profiles };
}
