# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Install the per-user macOS launcher, its Finder icon and the optional sign-in action.

# Read the first byte written by the app so prior settings with a newline still work.
desktop_flag() {
  [[ -f $desktop_settings/$1 && "$(head -c 1 "$desktop_settings/$1")" == 1 ]]
}

# Make the individual bind-mounted files writable to the app container, inside a private host directory.
prepare_desktop_flags() (
  umask 077
  mkdir -p "$desktop_settings"
  local flag
  for flag in desktop-autostart desktop-fullscreen; do
    if [[ ! -e $desktop_settings/$flag ]]; then printf 0 > "$desktop_settings/$flag"; fi
    chmod 666 "$desktop_settings/$flag"
  done
)

# Escape the installed launcher path for use in a property list string.
desktop_xml() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

# Produce a Finder bundle and LaunchAgent that start the current installed app without the source folder.
configure_macos_desktop() {
  local action=$1 bundle="$install_dir/DartScorator.app" shortcut="$HOME/Desktop/DartScorator.app"
  local launch="$install_dir/open-dartscorator.sh" launcher="$install_dir/launcher/scripts"
  local label=org.dartscorator.desktop agent size icons
  if [[ -n ${DARTSCORATOR_MACOS_INSTALL_DIR:-} && $install_dir != "$HOME/Library/Application Support/Dart Scorator" ]]; then
    label="$label.$(printf '%s' "$install_dir" | cksum | cut -d ' ' -f 1)"
  fi
  agent="$HOME/Library/LaunchAgents/$label.plist"
  if [[ $action == remove ]]; then
    if [[ -L $shortcut && $(readlink "$shortcut") == "$bundle" ]]; then rm -- "$shortcut"; fi
    if [[ -f $agent ]] && grep -Fq "$(desktop_xml "$launch")" "$agent"; then
      launchctl bootout "gui/$(id -u)" "$agent" >/dev/null 2>&1 || true
      rm -- "$agent"
    fi
    if [[ -f $bundle/Contents/.dartscorator-launcher && ! -L $bundle ]]; then rm -rf -- "$bundle"; fi
    rm -f -- "$launch"
    return
  fi

  mkdir -p "$launcher/macos" "$HOME/Library/LaunchAgents"
  cp "$root/scripts/install-ui.sh" "$launcher/"
  cp "$root/scripts/macos/"{install,desktop}.sh "$launcher/macos/"
  {
    printf '#!/bin/bash\n'
    printf 'export DARTSCORATOR_MACOS_INSTALL_DIR=%q\n' "$install_dir"
    printf 'exec /bin/bash %q "$@"\n' "$launcher/macos/install.sh"
  } > "$launch"
  chmod 755 "$launch"
  if [[ ! -e $bundle || ( ! -L $bundle && -f $bundle/Contents/.dartscorator-launcher ) ]]; then
    mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
    touch "$bundle/Contents/.dartscorator-launcher"
    printf '#!/bin/bash\nexec %q --open\n' "$launch" > "$bundle/Contents/MacOS/DartScorator"
    chmod 755 "$bundle/Contents/MacOS/DartScorator"
    cat > "$bundle/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$label</string>
<key>CFBundleName</key><string>DartScorator</string>
<key>CFBundleExecutable</key><string>DartScorator</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>DartScorator.icns</string>
</dict></plist>
PLIST
    icons="$(mktemp -d "$install_dir/icons.XXXXXX")"
    mkdir "$icons/DartScorator.iconset"
    for size in 16 32 128 256 512; do
      sips -z "$size" "$size" "$root/images/dartscorator_icon.png" \
        --out "$icons/DartScorator.iconset/icon_${size}x${size}.png" >/dev/null
      sips -z "$((size * 2))" "$((size * 2))" "$root/images/dartscorator_icon.png" \
        --out "$icons/DartScorator.iconset/icon_${size}x${size}@2x.png" >/dev/null
    done
    iconutil -c icns "$icons/DartScorator.iconset" -o "$bundle/Contents/Resources/DartScorator.icns"
    rm -rf -- "$icons"
    if [[ -d $HOME/Desktop && ! -e $shortcut && ! -L $shortcut ]]; then ln -s "$bundle" "$shortcut"; fi
  fi
  if [[ ! -e $agent ]] || grep -Fq "$(desktop_xml "$launch")" "$agent"; then
    cat > "$agent" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array><string>$(desktop_xml "$launch")</string><string>--autostart</string></array>
<key>RunAtLoad</key><true/>
<key>LimitLoadToSessionType</key><string>Aqua</string>
</dict></plist>
PLIST
  fi
}

# Open the default browser normally, or use an isolated profile in an installed kiosk-capable browser.
open_macos_browser() {
  local url=$1 app folder profile
  if desktop_flag desktop-fullscreen; then
    for app in "Google Chrome" "Microsoft Edge" "Brave Browser" Firefox; do
      for folder in /Applications "$HOME/Applications"; do
        [[ -d $folder/$app.app ]] || continue
        profile="$install_dir/browser/$app"
        mkdir -p "$profile"
        if [[ $app == Firefox ]]; then
          open -n -a "$folder/$app.app" --args --no-remote --profile "$profile" --kiosk "$url"
        else
          open -n -a "$folder/$app.app" --args "--user-data-dir=$profile" --no-first-run --kiosk "$url"
        fi
        return
      done
    done
    printf '%s\n' 'Fullscreen mode requires Chrome, Edge, Brave or Firefox.' >&2
  fi
  open "$url"
}
