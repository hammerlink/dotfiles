import { assertEquals, assertRejects } from "jsr:@std/assert@^1";
import {
  configFrom,
  helpers,
  isEnabled,
  loadConfig,
  selectable,
  toggle,
} from "../../config.ts";
import { crates } from "../../cargo.ts";
import { claude } from "../../claude.ts";
import { desktop } from "../../desktop.ts";
import { packages } from "../../packages.ts";
import { profiles } from "../../profiles.ts";
import { setups } from "../../setup.ts";

async function load(content: unknown) {
  const path = await Deno.makeTempFile();
  try {
    await Deno.writeTextFile(path, JSON.stringify(content));
    return await loadConfig(path);
  } finally {
    await Deno.remove(path);
  }
}

Deno.test("a missing or empty config counts as a new device", async () => {
  assertEquals(await loadConfig("/nonexistent/config.json"), undefined);
  assertEquals(await load({}), undefined);
});

Deno.test("the current format is read", async () => {
  assertEquals(await load({ profiles: ["ide"], disabled: ["rg"] }), {
    profiles: ["ide"],
    enabled: [],
    disabled: ["rg"],
  });
});

Deno.test("an unexpected shape is an error", async () => {
  for (
    const bad of [[], { enabled: "fish" }, { enable: [] }, { packages: [] }]
  ) {
    await assertRejects(() => load(bad), Error, "invalid config");
  }
});

Deno.test("the old format keeps what was explicitly on", async () => {
  const config = await load({
    packages: {
      "apt-packages": { enabled: true },
      fish: { enabled: true, linked: true },
      nix: { enabled: true },
      rust: { enabled: false },
      nvim: { linked: true },
    },
    setup: { "git-config": true, "default-shell": false },
  });
  assertEquals(config, {
    profiles: [],
    disabled: [],
    enabled: ["system-packages", "fish", "cargo-tools", "git-config"],
  });
});

Deno.test("push-guard is always on, tools never are", () => {
  const config = {
    profiles: [],
    enabled: ["backup"],
    disabled: ["push-guard"],
  };
  assertEquals(isEnabled({ name: "push-guard" }, config), true);
  assertEquals(isEnabled({ name: "backup", onDemand: true }, config), false);
});

Deno.test("profiles, enabled and disabled combine", () => {
  const config = {
    profiles: ["terminal"],
    enabled: ["nvim"],
    disabled: ["atuin"],
  };
  const on = ["fish", "atuin", "nvim", "opencode"]
    .filter((name) => isEnabled({ name }, config));
  assertEquals(on, ["fish", "nvim"]);
});

Deno.test("only exceptions to the profiles are stored", () => {
  const items = ["fish", "atuin", "nvim", "rust"].map((name) => ({ name }));
  const config = configFrom(["terminal"], new Set(["fish", "nvim"]), items, {
    profiles: ["ide"],
    enabled: ["nvim", "away"],
    disabled: [],
  });
  assertEquals(config, {
    profiles: ["terminal"],
    enabled: ["nvim", "away"],
    disabled: ["atuin"],
  });
});

Deno.test("ai and remote are never preselected", () => {
  const on = profiles.filter((p) => p.preselected()).map((p) => p.name);
  assertEquals(on.filter((n) => ["ai", "remote"].includes(n)), []);
});

Deno.test("profiles only name items that exist, with unique names", () => {
  const names = [...packages, ...crates, ...desktop, ...claude, ...setups]
    .map((i) => i.name);
  assertEquals(
    profiles.flatMap((p) => p.items).filter((n) => !names.includes(n)),
    [],
  );
  const all = [...names, ...profiles.map((p) => p.name)];
  assertEquals(all.length, new Set(all).size);
});

Deno.test("every item has a description", () => {
  const items = [...packages, ...crates, ...desktop, ...claude, ...setups];
  assertEquals(items.filter((i) => !i.description).map((i) => i.name), []);
});

Deno.test("items only needed by others cannot be selected", () => {
  const items = [...packages, ...crates, ...desktop, ...claude, ...setups];
  assertEquals(helpers(items).map((i) => i.name), [
    "cargo-binstall",
    "cargo-install-update",
  ]);
  const names = selectable(items).map((i) => i.name);
  assertEquals(names.includes("cargo-binstall"), false);
  assertEquals(names.includes("fnm"), true);
});

Deno.test("profiles and items can be toggled", () => {
  const items = ["fish", "just", "nvim", "opencode"].map((name) => ({ name }));
  const empty = { profiles: [], enabled: [], disabled: [] };
  const on = toggle(["terminal", "opencode"], true, items, empty);
  assertEquals(on, {
    profiles: ["terminal"],
    enabled: ["opencode"],
    disabled: [],
  });
  const off = toggle(["just", "opencode"], false, items, on);
  assertEquals(off, {
    profiles: ["terminal"],
    enabled: [],
    disabled: ["just"],
  });
  assertEquals(toggle(["just"], true, items, off).disabled, []);
  assertEquals(toggle(["terminal"], false, items, off), empty);
});
