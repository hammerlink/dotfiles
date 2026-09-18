const DOCKERFILE = "hup/test/Dockerfile";
const CONTEXT = "./hup";
const PLATFORM = "linux/amd64";
const REPO_ROOT = new URL("../../", import.meta.url).pathname;

async function buildStage(stage: string): Promise<void> {
  const tag = `hup-test:${stage}`;
  const status = await new Deno.Command("docker", {
    args: [
      "build",
      "--platform",
      PLATFORM,
      "--target",
      stage,
      "-t",
      tag,
      "-f",
      DOCKERFILE,
      CONTEXT,
    ],
    cwd: REPO_ROOT,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!status.success) {
    throw new Error(`docker build failed for stage: ${stage}`);
  }
}

Deno.test("docker stage: from-scratch", async () => {
  await buildStage("from-scratch");
});

Deno.test("docker stage: idempotent", async () => {
  await buildStage("idempotent");
});
