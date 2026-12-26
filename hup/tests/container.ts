import { REPO_ROOT } from "../core.ts";

export const HOME = "/home/tester";
export const REPO = `${HOME}/dotfiles`;

const BOOTSTRAP = `
  set -e
  export DEBIAN_FRONTEND=noninteractive
  if command -v pacman >/dev/null; then
    pacman -Syu --noconfirm --needed sudo curl git
  else
    apt-get update -qq
    apt-get install -y -qq sudo curl git ca-certificates
    # sudo drops DEBIAN_FRONTEND, and tzdata would ask for a timezone
    echo "debconf debconf/frontend select Noninteractive" | debconf-set-selections
  fi
  useradd -m -s /bin/bash tester
  echo "tester ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/tester
  mv /dotfiles ${REPO}
  chown -R tester: ${REPO}
`;

export type Result = { code: number; output: string };

export async function run(cmd: string, args: string[]): Promise<Result> {
  const { code, stdout, stderr } = await new Deno.Command(cmd, {
    args,
    stdin: "null",
  }).output();
  const decoder = new TextDecoder();
  return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
}

export function expectOk({ code, output }: Result): string {
  if (code !== 0) {
    throw new Error(`exit code ${code}\n${output.slice(-3000)}`);
  }
  return output;
}

/** Arguments for `docker` to run a command as the test user. */
export function dockerExec(
  id: string,
  command: string[],
  options: string[] = [],
): string[] {
  return [
    ...["exec", "-u", "tester", "-w", HOME],
    ...["-e", `HOME=${HOME}`, "-e", "USER=tester"],
    ...options,
    id,
    ...command,
  ];
}

/** Starts a throwaway container that stops by itself after `seconds`. */
export async function startContainer(
  image: string,
  seconds: number,
): Promise<string> {
  return expectOk(
    await run("docker", [
      ...["run", "-d", "--rm", "--init", "--pull", "always", "--quiet"],
      // test the public version, also on the home network
      "--add-host=forgejo.hammernet:127.0.0.1",
      ...[image, "sleep", String(seconds)],
    ]),
  ).trim();
}

/** Creates the test user and copies the working tree to their home. */
export async function prepareContainer(id: string): Promise<void> {
  expectOk(
    await run("bash", [
      "-c",
      `set -o pipefail; cd "$1"; git ls-files -co --exclude-standard -z |
       tar --null --ignore-failed-read -T - -cf - |
       docker exec -i "$2" sh -c 'mkdir /dotfiles && tar xf - -C /dotfiles'`,
      "_",
      REPO_ROOT,
      id,
    ]),
  );
  expectOk(await run("docker", ["exec", id, "bash", "-c", BOOTSTRAP]));
  expectOk(
    await run(
      "docker",
      dockerExec(id, [
        "bash",
        "-lc",
        `cd ${REPO} && git init -q && git add -A &&
         git -c user.name=t -c user.email=t@t commit -qm test`,
      ]),
    ),
  );
}

export async function removeContainer(id: string): Promise<void> {
  await run("docker", ["rm", "-f", id]);
}
