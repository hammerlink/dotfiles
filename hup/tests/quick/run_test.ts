import { assertEquals } from "jsr:@std/assert@^1";
import type { Item } from "../../core.ts";
import { runItems } from "../../run.ts";

/** Builds fake items that record when they are installed. */
function fakes() {
  const ran: string[] = [];
  const item = (
    name: string,
    upToDate: boolean,
    dependsOn: string[] = [],
  ): Item => ({
    name,
    dependsOn,
    check: () => Promise.resolve({ upToDate }),
    ensure: () => {
      ran.push(name);
      return Promise.resolve();
    },
  });
  return { ran, item };
}

const broken = () => Promise.reject(new Error("offline"));

Deno.test("a missing dependency is pulled in, once", async () => {
  const { ran, item } = fakes();
  const rust = item("rust", false);
  const binstall = item("binstall", false, ["rust"]);
  const rg = item("rg", false, ["binstall"]);
  const just = item("just", false, ["binstall", "rust"]);
  const failed = await runItems([rg, just], [just, rg, binstall, rust]);
  assertEquals(failed, []);
  assertEquals(ran, ["rust", "binstall", "rg", "just"]);
});

Deno.test("an up-to-date item does not run its dependencies", async () => {
  const { ran, item } = fakes();
  const rg = item("rg", true, ["rust"]);
  assertEquals(await runItems([rg], [rg, item("rust", false)]), []);
  assertEquals(ran, []);
});

Deno.test("a failed check does not run ensure, others continue", async () => {
  const { ran, item } = fakes();
  const deno = { ...item("deno", false), check: broken };
  const fish = item("fish", false);
  assertEquals(await runItems([deno, fish], [deno, fish]), ["deno"]);
  assertEquals(ran, ["fish"]);
});

Deno.test("an item fails when its dependency fails", async () => {
  const { ran, item } = fakes();
  const fnm = { ...item("fnm", false), ensure: broken };
  const node = item("node", false, ["fnm"]);
  const fish = item("fish", false);
  const failed = await runItems([node, fish], [node, fnm, fish]);
  assertEquals(failed.sort(), ["fnm", "node"]);
  assertEquals(ran, ["fish"]);
});

Deno.test("without a check, ensure always runs", async () => {
  const { ran, item } = fakes();
  const tools = { ...item("tools", true), check: undefined };
  assertEquals(await runItems([tools], [tools]), []);
  assertEquals(ran, ["tools"]);
});

Deno.test("cycles and unknown dependencies fail", async () => {
  const { ran, item } = fakes();
  const a = item("a", false, ["b"]);
  const b = item("b", false, ["a"]);
  const c = item("c", false, ["nope"]);
  assertEquals((await runItems([a, c], [a, b, c])).sort(), ["a", "b", "c"]);
  assertEquals(ran, []);
});
