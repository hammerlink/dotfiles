export type Profile = {
  name: string;
  description: string;
  items: string[];
  preselected: () => boolean;
  /** from the private repo; hup asks once whether to turn it on */
  private?: boolean;
};

function hasDesktop(): boolean {
  return ["xsessions", "wayland-sessions"].some((dir) => {
    try {
      return [...Deno.readDirSync(`/usr/share/${dir}`)].length > 0;
    } catch {
      return false;
    }
  });
}

export const profiles: Profile[] = [
  {
    name: "terminal",
    description: "system updates, shell and command line tools",
    items: [
      "system-upgrade",
      "fish",
      "default-shell",
      "atuin",
      "zellij",
      "rg",
      "just",
      "git-config",
    ],
    preselected: () => true,
  },
  {
    name: "languages",
    description: "Rust, Deno and Node",
    items: ["rust", "deno", "fnm", "node", "cargo-tools"],
    preselected: () => true,
  },
  {
    name: "ide",
    description: "nvim and what its plugins need",
    items: [
      "system-packages",
      "nvim",
      "tree-sitter",
      "rg",
      "fd",
      "clipboard",
      "fnm",
      "node",
    ],
    preselected: () => true,
  },
  {
    name: "desktop",
    description: "Alacritty as default terminal, with its font",
    items: ["alacritty", "nerd-font", "default-terminal"],
    preselected: hasDesktop,
  },
  {
    name: "ai",
    description: "AI tools, only where that is allowed",
    items: ["opencode", "agent-skills", "claude-settings"],
    preselected: () => false,
  },
  {
    name: "remote",
    description: "log in to this machine with your SSH keys",
    items: ["sshd", "github-ssh-keys", "ssh-passwords"],
    preselected: () => false,
  },
];

/** Names of all items in the given profiles. */
export function profileItems(names: string[]): Set<string> {
  return new Set(
    profiles.filter((p) => names.includes(p.name)).flatMap((p) => p.items),
  );
}
