#!/usr/bin/env bash
set -euo pipefail

echo "Stopping and disabling omarchy-token-meter systemd user services..."
systemctl --user stop omarchy-tokens.service omarchy-tokens-web.service 2>/dev/null || true
systemctl --user disable omarchy-tokens.service omarchy-tokens-web.service 2>/dev/null || true

rm -f "$HOME/.config/systemd/user/omarchy-tokens.service" "$HOME/.config/systemd/user/omarchy-tokens-web.service"
systemctl --user daemon-reload

echo "Removing binary symlinks..."
rm -f "$HOME/.local/bin/omatokens"
rm -f "$HOME/.local/bin/omatokens-accounts"
rm -f "$HOME/.local/bin/omatokens-web"
rm -f "$HOME/.local/bin/omatokens-task"

echo "Removing plugin symlinks..."
rm -rf "$HOME/.config/omarchy/plugins/io.github.1weell.token-meter"
rm -rf "$HOME/.config/omarchy/plugins/local.token-meter"

echo "-------------------------------------------------------"
echo "Uninstallation complete."
echo "Your data in ~/.local/share/omarchy-tokens/ and ~/.config/omarchy-tokens/ was preserved."
echo "If you wish to remove your historical token database as well, delete:"
echo "  rm -rf ~/.local/share/omarchy-tokens ~/.config/omarchy-tokens"
echo "Run 'omarchy restart shell' to refresh your bar."
