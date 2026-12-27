# Dotfiles of hammerlink

Managed with [Deno](https://deno.land/). Config files live under `.config/` and
are symlinked into `~/.config/`. The `hup` CLI keeps your packages and machine
setup in sync from anywhere on the system.

These are my personal settings. To use them yourself, first change the name,
email and GitHub user at the top of `hup/setup.ts`: they set your Git identity
and decide whose SSH keys can log in.

## Setup

Requires [Deno](https://deno.land/) (installed automatically if missing). Run
once on a new machine:

```sh
./install.sh
```

This installs Deno (if needed), installs the `hup` CLI globally, then runs
`hup`. On a fresh machine `hup` asks what the machine is for, saves your choices
to `~/.config/hup/config.json` and applies them.

Supports Ubuntu-based distros (Zorin OS, Pop!_OS) and Arch. Pass `--yes` to
accept the default selections without prompting.

## Day-to-day

```sh
hup                   # pull the dotfiles, then sync everything enabled
hup install ide rg    # install or update profiles or items once
hup list              # list profiles, items and tools
hup config            # choose profiles and single items for this machine
hup enable ai         # turn on a profile or item, and install it now
hup disable just      # turn one off, without uninstalling it
hup reset             # make the dotfiles match the remote, after a backup
hup <tool>            # run an on-demand tool
```

`hup` is idempotent: items that are already up to date are skipped. Safe to
re-run any time. Unfinished setup tasks may ask for your `sudo` password.

It first pulls this repo (fast-forward only) and restarts itself when there are
new commits. If the pull fails, it warns and carries on. When local changes or
rewritten history block it, `hup reset` sets those aside.

## Profiles

Each machine picks what it is for; everything can still be changed per item.

| Profile     | Items                                                                                    | Preselected         |
| ----------- | ---------------------------------------------------------------------------------------- | ------------------- |
| `terminal`  | `system-upgrade`, `fish`, `default-shell`, `atuin`, `zellij`, `rg`, `just`, `git-config` | yes                 |
| `languages` | `rust`, `deno`, `fnm`, `node`, `cargo-tools`                                             | yes                 |
| `ide`       | `system-packages`, `nvim`, `tree-sitter`, `rg`, `fd`, `clipboard`, `fnm`, `node`         | yes                 |
| `desktop`   | `alacritty`, `nerd-font` (FiraCode), `default-terminal`                                  | only with a desktop |
| `ai`        | `opencode`, `agent-skills`, `claude-settings`                                            | no                  |
| `remote`    | `sshd`, `github-ssh-keys`, `ssh-passwords`                                               | no                  |

`system-upgrade` refreshes `apt` or `pacman`, lists every package that would
change and asks before upgrading; `--yes` upgrades without asking. It never
removes packages on Ubuntu. On Arch it installs `pacman-contrib` to look for
updates safely. Turn it off with `hup disable system-upgrade`.

`claude-settings` stops Claude Code from pushing with Git. It adds
`.config/claude/settings.json` to the settings a machine already has, instead of
linking it.

`github-ssh-keys` adds the public keys from `github.com/hammerlink.keys`.
`ssh-passwords` asks once whether to turn off password login. To be asked again,
delete `/etc/ssh/sshd_config.d/10-hup.conf`.

`default-terminal` supports GNOME (Ubuntu, Zorin OS, Arch) and COSMIC. On Ubuntu
22.04 Alacritty is compiled, because it is not packaged there.

Items declare `dependsOn` (e.g. `node` needs `fnm`). Dependencies are installed
when an item needs work, even if they are not enabled themselves.
`cargo-binstall` and `cargo-install-update` are only installed that way.

`~/.config/hup/config.json` stores the profiles and the exceptions to them, so a
new item in a profile reaches every machine that uses it. Turning something off
stops managing it, but does not uninstall it.

```json
{ "profiles": ["terminal", "ide"], "enabled": ["just"], "disabled": ["atuin"] }
```

## Private settings

`private/` is ignored here and can hold a separate private repo. If present,
`hup` adds the `items` and `profiles` from `private/hup.ts` and fish loads
`private/env.fish`. Everything works without it. `hup` asks once whether to turn
on a private profile, also when the repo only shows up later.

`hup` clones and updates it by itself from the home network, checked against the
home CA in `certs/`. Elsewhere it prints a warning and carries on.

## Testing

```sh
cd hup
deno task test:quick           # logic only, takes seconds
deno task test                 # Ubuntu 24.04 and Arch in parallel
deno task test:all             # also Ubuntu 22.04, which is being phased out
deno task test --filter arch   # a single distro
```

The quick tests use temporary folders and never install anything. `test` runs a
full `install.sh --yes` of the working tree in fresh containers, checks that
every tool, config and setup task works, then installs again to confirm nothing
changes. Only needs Docker; nothing is cached between runs.

To look around in a fresh install yourself, for example to try nvim:

```sh
deno task try          # Ubuntu 24.04
deno task try --arch   # Arch
```

This installs the working tree with the default profiles and logs in with fish.
`~/samples` has small projects to open. The container is deleted on exit.

## Structure

```
.config/            # dotfiles symlinked into ~/.config/
  alacritty/ atuin/ fish/ nvim/ opencode/ zellij/
.agents/skills/     # agent skills, symlinked into ~/.agents/skills
certs/              # home CA certificate, verifies the private repo
hup/                # the hup CLI
  mod.ts            # CLI entrypoint: commands
  run.ts            # check -> dependencies -> ensure, links configs
  config.ts         # loads and saves the config, selection
  profiles.ts       # which items belong together
  pull.ts           # pulls this repo and restarts
  private.ts        # fetches and loads the optional private repo
  core.ts           # shared helpers: shell, download, symlink, distro
  packages.ts       # packages
  cargo.ts          # tools written in Rust and how they are installed
  claude.ts         # adds shared settings for Claude Code
  desktop.ts        # Alacritty, its font and the default terminal
  setup.ts          # machine setup tasks
  system.ts         # apt or pacman upgrades
  tests/            # Docker install tests, one file per distro
    quick/          # logic tests without Docker
install.sh          # bootstrap: deno + hup, then runs hup
```
