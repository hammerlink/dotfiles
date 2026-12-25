import { $, ASSUME_YES } from "./core.ts";

const RESTARTED = "HUP_RESTARTED";

/** Runs git without ever waiting for a password. */
export function git(args: string[]) {
  return $`git ${args}`
    .env({
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "",
      GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=5",
    })
    .timeout("20s").noThrow().stdin("null").stdout("piped").stderr("piped");
}

export function gitError(res: { code: number; stderr: string }): string {
  if (res.code === 124) return "timed out";
  const lines = res.stderr.trim().split("\n");
  return lines.find((l) => /^(fatal|error|ssh):/.test(l)) ?? lines[0];
}

/** Returns whether new commits came in. */
export async function pull(repo: string): Promise<boolean> {
  const run = (...args: string[]) => git(["-C", repo, ...args]);
  if ((await run("rev-parse", "--abbrev-ref", "@{upstream}")).code !== 0) {
    return false;
  }
  const before = (await run("rev-parse", "HEAD")).stdout;
  const res = await run(
    ...["-c", "merge.autoStash=false", "-c", "rebase.autoStash=false"],
    ...["pull", "--ff-only", "--no-rebase"],
  );
  if (res.code !== 0) {
    console.warn(`warning: dotfiles not updated: ${gitError(res)}`);
    if (/fast-forward|would be overwritten/.test(res.stderr)) {
      console.warn('Run "hup reset" to match the remote again.');
    }
    return false;
  }
  return (await run("rev-parse", "HEAD")).stdout !== before;
}

/** Pulls the dotfiles and restarts once when hup itself may have changed. */
export async function pullAndRestart(repo: string): Promise<void> {
  if (Deno.env.get(RESTARTED)) return;
  if (!(await pull(repo))) return;
  console.log("==> Dotfiles updated, restarting hup");
  const { code } =
    await $`${Deno.execPath()} run --allow-all ${Deno.mainModule} ${Deno.args}`
      .env(RESTARTED, "1").noThrow();
  Deno.exit(code);
}

/** Makes the repo match its remote, keeping a backup of what was different. */
export async function resetToRemote(repo: string): Promise<void> {
  const run = async (...args: string[]) => {
    const res = await git(["-C", repo, ...args]);
    if (res.code !== 0) throw new Error(gitError(res));
    return res.stdout.trim();
  };
  const upstream = await run("rev-parse", "--abbrev-ref", "@{upstream}");
  await run("fetch");
  const commits = await run("log", "--oneline", "@{upstream}..HEAD");
  const changes = await run("status", "--short", "--untracked-files=no");

  if (commits) console.log(`Commits that are not in ${upstream}:\n${commits}`);
  if (changes) console.log(`Uncommitted changes:\n${changes}`);
  if ((commits || changes) && !ASSUME_YES) {
    const ok = await $.confirm({
      message: `Set these aside and match ${upstream}?`,
      default: false,
    });
    if (!ok) return console.log("Nothing changed.");
  }

  const backup = `hup-backup-${new Date().toISOString().replace(/\D/g, "")}`;
  if (commits) {
    await run("branch", backup);
    console.log(`Commits kept in branch ${backup}`);
  }
  if (changes) {
    // stashing needs an identity, which a new machine may not have
    await run(
      ...["-c", "user.name=hup", "-c", "user.email=hup@localhost"],
      ...["stash", "push", "-m", backup],
    );
    console.log(`Changes kept in "git stash list" as ${backup}`);
  }
  await run("reset", "--hard", "@{upstream}");
  console.log(`Dotfiles now match ${upstream}. Run "hup" to apply them.`);
}
