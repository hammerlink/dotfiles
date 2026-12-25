import { assertEquals, assertThrows } from "jsr:@std/assert@^1";
import { putFirst, setCosmicTerminal } from "../../desktop.ts";

Deno.test("Alacritty becomes the first terminal in the list", () => {
  assertEquals(putFirst("", "A.desktop"), "A.desktop\n");
  const list = putFirst("B.desktop\nA.desktop\n", "A.desktop");
  assertEquals(list, "A.desktop\nB.desktop\n");
  assertEquals(putFirst(list, "A.desktop"), list);
});

Deno.test("COSMIC's other actions are kept", () => {
  const mine = 'Terminal: "/usr/bin/alacritty"';
  const set = (text: string) => setCosmicTerminal(text, "/usr/bin/alacritty");
  assertEquals(set(""), `{\n    ${mine},\n}\n`);
  assertEquals(set(set("")), set(""));
  assertEquals(
    set('{\n    WebBrowser: "x",\n    Terminal: "cosmic-term",\n}'),
    `{\n    WebBrowser: "x",\n    ${mine},\n}`,
  );
  assertEquals(
    set('{\n    WebBrowser: "x",\n}'),
    `{\n    ${mine},\n    WebBrowser: "x",\n}`,
  );
  assertEquals(set('{Terminal: "cosmic-term"}'), `{${mine}}`);
  assertThrows(() => set("nonsense"));
});
