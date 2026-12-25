set -l private (realpath $__fish_config_dir)/../../private/env.fish
test -f $private; and source $private
