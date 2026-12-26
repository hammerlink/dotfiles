import { assertEquals } from "jsr:@std/assert@^1";
import { formatUpgrades, parseApt, parsePacman } from "../../system.ts";

Deno.test("apt upgrades are read, including new packages", () => {
  const output = `Calculating upgrade...
The following packages have been kept back:
  held
Inst base-files [13ubuntu10.4] (13ubuntu10.5 Ubuntu:24.04/noble-updates [amd64])
Inst console-setup [1.226] (1.226.1 Ubuntu:24.04/noble-updates [all]) []
Inst linux-image-6.8 (6.8.0-1 Ubuntu:24.04/noble-updates [amd64])
Conf base-files (13ubuntu10.5 Ubuntu:24.04/noble-updates [amd64])
`;
  const upgrades = parseApt(output);
  assertEquals(upgrades, [
    { name: "base-files", from: "13ubuntu10.4", to: "13ubuntu10.5" },
    { name: "console-setup", from: "1.226", to: "1.226.1" },
    { name: "linux-image-6.8", from: undefined, to: "6.8.0-1" },
  ]);
  assertEquals(
    formatUpgrades(upgrades),
    `  base-files       13ubuntu10.4 -> 13ubuntu10.5
  console-setup    1.226        -> 1.226.1
  linux-image-6.8  (new)        -> 6.8.0-1`,
  );
});

Deno.test("pacman upgrades are read", () => {
  assertEquals(parsePacman("base 3-3 -> 3-4\n"), [
    { name: "base", from: "3-3", to: "3-4" },
  ]);
  assertEquals(parsePacman(""), []);
});
