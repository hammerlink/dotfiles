import { join } from "@std/path";
import { assertEquals } from "jsr:@std/assert@^1";
import { addSettings } from "../../claude.ts";
import { DOTFILES_CONFIG } from "../../core.ts";

const shared = JSON.parse(
  await Deno.readTextFile(join(DOTFILES_CONFIG, "claude", "settings.json")),
);

Deno.test("shared settings are added once, existing ones are kept", () => {
  const mine = {
    theme: "dark",
    permissions: { deny: ["Read(secret)"], allow: ["Bash(ls)"] },
  };
  const merged = addSettings(mine, shared);
  assertEquals(merged, {
    theme: "dark",
    permissions: {
      deny: ["Read(secret)", ...shared.permissions.deny],
      allow: ["Bash(ls)"],
    },
    hooks: shared.hooks,
  });
  assertEquals(addSettings(merged, shared), merged);
});

Deno.test({
  name: "the hook blocks pushing and nothing else",
  ignore: !(await new Deno.Command("sh", { args: ["-c", "command -v jq"] })
    .output()).success,
  fn: async () => {
    const hook = shared.hooks.PreToolUse[0].hooks[0].command;
    const isBlocked = async (command: string) => {
      const process = new Deno.Command("sh", {
        args: ["-c", hook],
        stdin: "piped",
        stdout: "piped",
      }).spawn();
      const writer = process.stdin.getWriter();
      await writer.write(
        new TextEncoder().encode(JSON.stringify({ tool_input: { command } })),
      );
      await writer.close();
      const { stdout } = await process.output();
      return new TextDecoder().decode(stdout).includes('"deny"');
    };
    const blocked = [
      "git push",
      "git push --force-with-lease origin main",
      "cd repo && git push",
      "git status\ngit push",
      "git -C private push",
      'git -C "my repo" push',
      "GIT_TRACE=1 timeout 30 git push origin",
    ];
    const allowed = [
      "git status",
      "git stash push -m x",
      'git commit -m "explain push guard"',
      "git log --grep push",
      "docker push image",
    ];
    for (const command of blocked) {
      assertEquals(await isBlocked(command), true, command);
    }
    for (const command of allowed) {
      assertEquals(await isBlocked(command), false, command);
    }
  },
});
