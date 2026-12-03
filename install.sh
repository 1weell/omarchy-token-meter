#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user" "$HOME/.config/omarchy/plugins"
mkdir -p "$HOME/.local/share/omarchy-tokens"
chmod 700 "$HOME/.local/share/omarchy-tokens"

link_plugin() {
  local target="$1"
  if [[ -L "$target" ]]; then
    rm "$target"
  elif [[ -e "$target" ]]; then
    echo "Refusing to replace non-symlink plugin path: $target" >&2
    return 1
  fi
  ln -s "$ROOT" "$target"
}

ln -sfn "$ROOT/bin/omatokens" "$HOME/.local/bin/omatokens"
ln -sfn "$ROOT/bin/omatokens-accounts" "$HOME/.local/bin/omatokens-accounts"
ln -sfn "$ROOT/bin/omatokens-web" "$HOME/.local/bin/omatokens-web"
ln -sfn "$ROOT/bin/omatokens-task" "$HOME/.local/bin/omatokens-task"

# Symlink repo root as plugin for both new marketplace id and legacy local id.
# Refuse to recursively remove real directories at these paths.
link_plugin "$HOME/.config/omarchy/plugins/io.github.1weell.token-meter"
link_plugin "$HOME/.config/omarchy/plugins/local.token-meter"

rm -f "$HOME/.config/systemd/user/omarchy-tokens.service" "$HOME/.config/systemd/user/omarchy-tokens-web.service"
cp "$ROOT/systemd/omarchy-tokens.service" "$HOME/.config/systemd/user/omarchy-tokens.service"
cp "$ROOT/systemd/omarchy-tokens-web.service" "$HOME/.config/systemd/user/omarchy-tokens-web.service"
systemctl --user daemon-reload
systemctl --user enable omarchy-tokens.service omarchy-tokens-web.service
systemctl --user restart omarchy-tokens.service omarchy-tokens-web.service

echo "Installed omarchy-token-meter from $ROOT"
echo "Web dashboard running at: http://127.0.0.1:8765"
echo "Owner token: run 'omatokens-web --print-token' to unlock the dashboard."
echo "Run 'omarchy restart shell' if the bar widget needs a reload."
