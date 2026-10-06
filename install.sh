#!/usr/bin/env bash
# Adds an `rtler` command to ~/.local/bin and an app-menu entry.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
chmod +x "$DIR/rtler.py"
ln -sf "$DIR/rtler.py" "$HOME/.local/bin/rtler"
cat > "$HOME/.local/share/applications/rtler.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=rtler
Comment=Mixed Persian/English (RTL/LTR) text & Markdown viewer
Exec=$DIR/rtler.py --app
Icon=accessories-text-editor
Terminal=false
Categories=Utility;TextEditor;
DESKTOP
echo "✓ installed: run 'rtler' (or 'rtler --app'), or find 'rtler' in the app menu."
