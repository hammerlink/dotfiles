import {
  dockerExec,
  expectOk,
  prepareContainer,
  removeContainer,
  REPO,
  run,
  startContainer,
} from "./container.ts";

const unknown = Deno.args.filter((arg) => arg !== "--arch");
if (unknown.length) {
  console.error(`unknown option: ${unknown.join(" ")}\nusage: try [--arch]`);
  Deno.exit(2);
}
if (!Deno.stdin.isTerminal()) {
  console.error("try opens a shell, so it needs a terminal");
  Deno.exit(2);
}

const image = Deno.args.includes("--arch")
  ? "archlinux:latest"
  : "ubuntu:24.04";

async function interactive(id: string, command: string[]): Promise<number> {
  const { code } = await new Deno.Command("docker", {
    args: dockerExec(id, command, [
      ...["-it", "-e", "TERM=xterm-256color", "-e", "COLORTERM=truecolor"],
      ...["-e", "LANG=C.UTF-8"],
    ]),
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn().status;
  return code;
}

console.log(`==> Starting ${image}`);
const id = await startContainer(image, 24 * 3600);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  Deno.addSignalListener(signal, async () => {
    await removeContainer(id);
    Deno.exit(130);
  });
}

try {
  console.log("==> Preparing the container");
  await prepareContainer(id);
  expectOk(
    await run(
      "docker",
      dockerExec(id, ["cp", "-r", `${REPO}/hup/tests/samples`, "."]),
    ),
  );
  const code = await interactive(id, ["sh", `${REPO}/install.sh`, "--yes"]);
  if (code === 0) {
    console.log(
      "\n==> Ready. Try: nvim ~/samples (type exit to delete it all)",
    );
    await interactive(id, ["fish", "-l"]);
  } else {
    console.error(`\n==> install.sh failed (exit code ${code}), opening bash`);
    await interactive(id, ["bash", "-l"]);
  }
} finally {
  console.log("==> Deleting the container");
  await removeContainer(id);
}
