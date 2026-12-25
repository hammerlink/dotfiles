import { REPO_ROOT } from "../core.ts";
import { crates } from "../cargo.ts";
import { desktop } from "../desktop.ts";
import { packages } from "../packages.ts";

const HOME = "/home/tester";
const REPO = `${HOME}/dotfiles`;

const COMMANDS = [
  "python3 --version",
  "python3 -m pip --version",
  "unzip -v",
  "cargo --version",
  "rustc --version",
  "cargo-binstall -V",
  "cargo install-update --version",
  "atuin --version",
  "rg --version",
  "fd --version",
  "alacritty --version",
  "wl-copy --version",
  "xclip -version",
  "command zellij --version",
  "fnm --version",
  "just --version",
  "node --version",
  "npm --version",
  "deno --version",
  "nvim --version",
  "opencode --version",
  "hup --help",
];

const BOOTSTRAP = `
  set -e
  export DEBIAN_FRONTEND=noninteractive
  if command -v pacman >/dev/null; then
    pacman -Syu --noconfirm --needed sudo curl git
  else
    apt-get update -qq
    apt-get install -y -qq sudo curl git ca-certificates
  fi
  useradd -m -s /bin/bash tester
  echo "tester ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/tester
  mv /dotfiles ${REPO}
  chown -R tester: ${REPO}
`;

type Result = { code: number; output: string };

async function run(cmd: string, args: string[]): Promise<Result> {
  const { code, stdout, stderr } = await new Deno.Command(cmd, {
    args,
    stdin: "null",
  }).output();
  const decoder = new TextDecoder();
  return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
}

function expectOk({ code, output }: Result): string {
  if (code !== 0) {
    throw new Error(`exit code ${code}\n${output.slice(-3000)}`);
  }
  return output;
}

type Container = {
  asUser: (script: string) => Promise<Result>;
  inFish: (command: string) => Promise<Result>;
  check: (name: string, fn: () => Promise<unknown>) => Promise<unknown>;
  checkUser: (name: string, script: string) => Promise<unknown>;
};

/** Copies the working tree into a throwaway container. */
function testInContainer(
  name: string,
  image: string,
  fn: (c: Container) => Promise<void>,
): void {
  Deno.test(name, async (t) => {
    const id = expectOk(
      await run("docker", [
        ...["run", "-d", "--rm", "--init", "--pull", "always", "--quiet"],
        // test the public version, also on the home network
        "--add-host=forgejo.hammernet:127.0.0.1",
        // expires on its own if the test run is interrupted
        ...[image, "sleep", "3600"],
      ]),
    ).trim();

    const asUser = (script: string) =>
      run("docker", [
        ...["exec", "-u", "tester", "-w", HOME],
        ...["-e", `HOME=${HOME}`, "-e", "USER=tester", id],
        ...["bash", "-lc", script],
      ]);
    const inFish = (command: string) =>
      run("docker", [
        ...["exec", "-u", "tester", "-w", HOME, id],
        ...["env", "-i", `HOME=${HOME}`, "USER=tester", "TERM=xterm"],
        ...["PATH=/usr/local/bin:/usr/bin:/bin", "fish", "-lic", command],
      ]);
    const check = (name: string, fn: () => Promise<unknown>) =>
      t.step(name, async () => void await fn());
    const checkUser = (name: string, script: string) =>
      check(name, async () => expectOk(await asUser(script)));

    try {
      await check("prepare container", async () => {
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
          await asUser(
            `cd ${REPO} && git init -q && git add -A &&
             git -c user.name=t -c user.email=t@t commit -qm test`,
          ),
        );
      });

      await fn({ asUser, inFish, check, checkUser });
    } finally {
      await run("docker", ["rm", "-f", id]);
    }
  });
}

/** Runs the full install and verifies it. */
export function testInstall(image: string): void {
  testInContainer(
    `install on ${image}`,
    image,
    async ({ asUser, inFish, check, checkUser }) => {
      await check("install.sh succeeds", async () => {
        const res = await asUser(`sh ${REPO}/install.sh --yes`);
        const log = await Deno.makeTempFile({ prefix: "hup-install-" });
        await Deno.writeTextFile(log, res.output);
        if (res.code !== 0) console.error(`full log: ${log}`);
        else await Deno.remove(log);
        expectOk(res);
        const fallback = res.output.match(/^cargo binstall failed.*/m);
        if (fallback) throw new Error(fallback[0]);
      });
      await checkUser(
        "no AI by default",
        "! ls ~/.opencode ~/.config/opencode ~/.agents 2>/dev/null",
      );
      await checkUser(
        "other profiles",
        `sh ${REPO}/install.sh install ai desktop remote --yes`,
      );

      for (const command of COMMANDS) {
        await check(command, async () => expectOk(await inFish(command)));
      }
      for (const { name, config } of [...packages, ...crates, ...desktop]) {
        if (!config) continue;
        await checkUser(
          `config linked: ${name}`,
          `[ "$(readlink ~/.config/${config})" = ${REPO}/.config/${config} ]`,
        );
      }
      await checkUser(
        "font installed",
        "fc-list : family | grep -q 'FiraCode Nerd Font Mono'",
      );
      await checkUser(
        "alacritty is the default terminal",
        `export PATH="$HOME/.cargo/bin:$PATH"
         grep -qx Alacritty.desktop ~/.config/xdg-terminals.list
         if command -v update-alternatives; then
           [ "$(readlink -f /usr/bin/x-terminal-emulator)" = "$(command -v alacritty)" ]
         else command -v xdg-terminal-exec; fi`,
      );
      await checkUser(
        "alacritty is in the app menu",
        `entry=$(ls ~/.local/share/applications/Alacritty.desktop \
           /usr/share/applications/Alacritty.desktop 2>/dev/null | head -1)
         command -v "$(sed -n 's/^Exec=//p' "$entry" | head -1)"`,
      );
      await checkUser(
        "rust can link",
        `echo 'fn main() {}' > /tmp/t.rs && ~/.cargo/bin/rustc /tmp/t.rs -o /tmp/t && /tmp/t`,
      );
      await checkUser(
        "python venv",
        "python3 -m venv /tmp/venv && /tmp/venv/bin/pip --version",
      );
      await checkUser(
        "opencode plugins",
        "test -d ~/.config/opencode/node_modules",
      );
      await check("fish starts without output", async () => {
        const output = expectOk(await inFish("true"));
        // vi mode sets the cursor shape on startup
        // deno-lint-ignore no-control-regex
        const rest = output.replace(/\x1b\[\d* q/g, "").trim();
        if (rest) throw new Error(rest);
      });
      await checkUser(
        "login shell is fish",
        "getent passwd tester | grep -q '/fish$'",
      );
      await checkUser("git identity", "git config --global user.email");
      await checkUser(
        "agent skills linked",
        `[ "$(readlink ~/.agents/skills)" = ${REPO}/.agents/skills ]`,
      );
      await checkUser(
        "claude settings",
        "jq -e '.hooks.PreToolUse[0] and .permissions.deny[0]' ~/.claude/settings.json",
      );
      await checkUser("ssh server", "test -x /usr/sbin/sshd");
      await checkUser(
        "github ssh keys",
        `set -eo pipefail
         curl -fsS https://github.com/hammerlink.keys | while read -r key; do
           grep -qF "$key" ~/.ssh/authorized_keys
         done
         [ "$(stat -c %a ~/.ssh ~/.ssh/authorized_keys | xargs)" = "700 600" ]`,
      );
      await check("installers left repo untouched", async () => {
        const output = expectOk(
          await asUser(
            `cd ${REPO} && git status --porcelain && git diff`,
          ),
        );
        if (output.trim()) throw new Error(output);
      });
      await check("second run changes nothing", async () => {
        const output = expectOk(await asUser(`sh ${REPO}/install.sh --yes`));
        const changed = output.split("\n").filter((l) =>
          l.startsWith("==>") && l !== "==> cargo-tools"
        );
        if (changed.length) throw new Error(changed.join("\n"));
      });
    },
  );
}

/** Installs single items on an otherwise fresh machine. */
export function testInstallOne(image: string): void {
  testInContainer(
    `single items on ${image}`,
    image,
    async ({ asUser, inFish, check, checkUser }) => {
      await check("hup install rg", async () => {
        expectOk(await asUser(`sh ${REPO}/install.sh install rg --yes`));
        expectOk(await asUser("~/.cargo/bin/rg --version"));
      });
      await checkUser("config is not created", "[ ! -e ~/.config/hup ]");
      await check("terminal needs no Rust", async () => {
        expectOk(await asUser(`sh ${REPO}/install.sh install terminal --yes`));
        expectOk(await asUser("! ls ~/.cargo/bin/cargo ~/.rustup 2>/dev/null"));
        for (const tool of ["atuin", "command zellij", "just", "rg"]) {
          expectOk(await inFish(`${tool} --version`));
        }
      });
      await check("--yes keeps an existing config", async () => {
        expectOk(
          await asUser(
            `rm ~/.config/fish && mkdir ~/.config/fish && echo mine > ~/.config/fish/mine &&
             sh ${REPO}/install.sh install fish --yes &&
             [ ! -L ~/.config/fish ] && grep -qx mine ~/.config/fish/mine`,
          ),
        );
      });
    },
  );
}
