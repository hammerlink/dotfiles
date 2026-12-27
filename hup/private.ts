import { join, toFileUrl } from "@std/path";
import { exists, type Item, REPO_ROOT } from "./core.ts";
import type { Profile } from "./profiles.ts";
import { git, gitError } from "./pull.ts";

// only resolves on the home network
const PRIVATE_URL = "https://forgejo.hammernet/hendrik/dotfiles-private.git";
const PRIVATE_DIR = join(REPO_ROOT, "private");
const CERTS = join(REPO_ROOT, "certs");

export async function syncPrivate(): Promise<void> {
  const cloned = await exists(join(PRIVATE_DIR, ".git"));
  // the CA proves this is the real home server, since hup runs code from it
  const res = await git(
    cloned ? ["-C", PRIVATE_DIR, "pull", "--ff-only"] : [
      "clone",
      "-c",
      `http.sslCAInfo=${join(CERTS, "hammer_root_ca.crt")}`,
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
