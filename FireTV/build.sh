#!/usr/bin/env sh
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

set -eu

PROJECT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if ! command -v java >/dev/null 2>&1; then
  echo "JDK 17 is required. Install Temurin/OpenJDK 17 and rerun this script." >&2
  exit 1
fi

JAVA_VERSION=$(java -version 2>&1 | awk -F'"' '/version/ { split($2, v, "."); print v[1]; exit }')
if [ "${JAVA_VERSION:-0}" -lt 17 ]; then
  echo "JDK 17 or newer is required (found Java ${JAVA_VERSION:-unknown})." >&2
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME=$ANDROID_SDK_ROOT
  export ANDROID_HOME
fi
if [ -z "${ANDROID_HOME:-}" ]; then
  for candidate in "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
    if [ -d "$candidate" ]; then ANDROID_HOME=$candidate; export ANDROID_HOME; break; fi
  done
fi
if [ -z "${ANDROID_HOME:-}" ]; then
  echo "Android SDK 35 is required. Set ANDROID_HOME or ANDROID_SDK_ROOT." >&2
  exit 1
fi

if [ ! -f "$ANDROID_HOME/platforms/android-35/android.jar" ]; then
  SDKMANAGER=$(find "$ANDROID_HOME/cmdline-tools" -name sdkmanager -type f 2>/dev/null | head -n 1 || true)
  if [ -z "$SDKMANAGER" ]; then
    echo "Android command-line tools are required to install SDK 35." >&2
    exit 1
  fi
  yes | "$SDKMANAGER" --licenses >/dev/null || true
  "$SDKMANAGER" 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools'
fi

chmod +x "$PROJECT_DIR/gradlew"
"$PROJECT_DIR/gradlew" -p "$PROJECT_DIR" --no-daemon assembleDebug
mkdir -p "$PROJECT_DIR/dist"
cp "$PROJECT_DIR/app/build/outputs/apk/debug/DartScorator-debug.apk" \
  "$PROJECT_DIR/dist/DartScorator-FireTV.apk"
echo "Build complete: $PROJECT_DIR/dist/DartScorator-FireTV.apk"
