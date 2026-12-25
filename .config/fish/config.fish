if status is-interactive
    fish_add_path -P $HOME/.local/bin
    set -gx PATH $HOME/.cargo/bin $PATH

    if type -q fnm
        fnm env --use-on-cd --shell fish | source
    end

    if test -s $HOME/hammer.fish
        source $HOME/hammer.fish
    end

    function nv
        echo -ne "\033]0;nvim ("(basename (pwd))")\007"
        nvim $argv
    end

    if type -q atuin
        atuin init fish | source
    end

    set -gx EDITOR nvim
end

# pnpm
if test -d "$HOME/.local/share/pnpm"
    set -gx PNPM_HOME "$HOME/.local/share/pnpm"
    if not string match -q -- $PNPM_HOME $PATH
        set -gx PATH "$PNPM_HOME" $PATH
    end
end

# opencode
if test -d "$HOME/.opencode/bin"
    fish_add_path -P $HOME/.opencode/bin
end

set -g fish_key_bindings fish_vi_key_bindings

function fish_user_key_bindings
    bind -M insert jk 'set fish_bind_mode default; commandline -f repaint'
    bind -M default gr gr
end

set -g fish_sequence_key_delay_ms 200
