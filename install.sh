#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user" "$HOME/.config/omarchy/plugins"

ln -sfn "$ROOT/bin/omatokens" "$HOME/.local/bin/omatokens"
ln -sfn "$ROOT/bin/omatokens-accounts" "$HOME/.local/bin/omatokens-accounts"
ln -sfn "$ROOT/bin/omatokens-web" "$HOME/.local/bin/omatokens-web"
ln -sfn "$ROOT/bin/omatokens-task" "$HOME/.local/bin/omatokens-task"

# Symlink repo root as plugin for both new marketplace id and legacy local id
rm -rf "$HOME/.config/omarchy/plugins/io.github.1weell.token-meter"
rm -rf "$HOME/.config/omarchy/plugins/local.token-meter"
ln -sfn "$ROOT" "$HOME/.config/omarchy/plugins/io.github.1weell.token-meter"
ln -sfn "$ROOT" "$HOME/.config/omarchy/plugins/local.token-meter"

rm -f "$HOME/.config/systemd/user/omarchy-tokens.service" "$HOME/.config/systemd/user/omarchy-tokens-web.service"
cp "$ROOT/systemd/omarchy-tokens.service" "$HOME/.config/systemd/user/omarchy-tokens.service"
cp "$ROOT/systemd/omarchy-tokens-web.service" "$HOME/.config/systemd/user/omarchy-tokens-web.service"
systemctl --user daemon-reload
systemctl --user enable omarchy-tokens.service omarchy-tokens-web.service
systemctl --user restart omarchy-tokens.service omarchy-tokens-web.service

echo "Installed omarchy-token-meter from $ROOT"
echo "Web dashboard running at: http://127.0.0.1:8765"
echo "Run 'omarchy restart shell' if the bar widget needs a reload."
