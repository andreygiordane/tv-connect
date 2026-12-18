#!/bin/bash
# Gera dist/tvconnect_<versão>_amd64.deb e dist/TVConnect-Setup-<versão>.exe
# Uso: bash build/build.sh [linux|windows]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
CACHE="$ROOT/build/cache"
DIST="$ROOT/dist"
VERSION=$(node -p "require('./package.json').version")
NODE_VERSION=22.23.5
TARGET=${1:-all}
mkdir -p "$CACHE" "$DIST"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

fetch() { [ -s "$CACHE/$2" ] || { curl -fL -o "$CACHE/$2.part" "$1" && mv "$CACHE/$2.part" "$CACHE/$2"; }; }

check_node() { (cd "$CACHE" && grep "  $1\$" SHASUMS256.txt | sha256sum -c -); }

stage_app() {
  mkdir -p "$1/app/node_modules"
  cp server.js channel.js store.js library.js package.json "$1/app/"
  cp -r public "$1/app/"
  cp -r node_modules/ws "$1/app/node_modules/"
}

fetch "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" SHASUMS256.txt
python3 build/icon.py "$WORK"

build_linux() {
  local name="node-v$NODE_VERSION-linux-x64"
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz" "$name.tar.xz"
  check_node "$name.tar.xz"
  local pkg="$WORK/deb"
  mkdir -p "$pkg/DEBIAN" "$pkg/opt/tvconnect" "$pkg/usr/bin" "$pkg/lib/systemd/system" \
    "$pkg/usr/share/applications" "$pkg/usr/share/icons/hicolor/scalable/apps"
  stage_app "$pkg/opt/tvconnect"
  tar -xJf "$CACHE/$name.tar.xz" -C "$WORK" "$name/bin/node"
  install -m755 "$WORK/$name/bin/node" "$pkg/opt/tvconnect/node"
  install -m755 build/linux/tvconnect "$pkg/usr/bin/tvconnect"
  install -m644 build/linux/tvconnect.service "$pkg/lib/systemd/system/"
  install -m644 build/linux/tvconnect.desktop "$pkg/usr/share/applications/"
  install -m644 "$WORK/tvconnect.svg" "$pkg/usr/share/icons/hicolor/scalable/apps/"
  install -m755 build/linux/postinst build/linux/prerm build/linux/postrm "$pkg/DEBIAN/"
  cat > "$pkg/DEBIAN/control" <<CONTROL
Package: tvconnect
Version: $VERSION
Architecture: amd64
Maintainer: TV Connect <tvconnect@localhost>
Depends: ffmpeg, adduser
Section: video
Priority: optional
Description: TV Connect - vídeos para as TVs da rede local
 Servidor com painel de controle, playlists e programação.
 Inicia junto com o computador, sem precisar de login.
CONTROL
  chmod -R u=rwX,go=rX "$pkg"
  dpkg-deb --root-owner-group --build "$pkg" "$DIST/tvconnect_${VERSION}_amd64.deb"
}

build_windows() {
  local name="node-v$NODE_VERSION-win-x64"
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.zip" "$name.zip"
  check_node "$name.zip"
  fetch "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe" WinSW-x64.exe
  if [ ! -s "$CACHE/ffmpeg-win.zip" ]; then
    local url
    url=$(curl -fsSL https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest \
      | grep -o 'https://[^"]*n[78]\.[0-9]-latest-win64-gpl-[78]\.[0-9]\.zip' | sort -V | tail -1)
    fetch "$url" ffmpeg-win.zip
  fi
  # makensis: usa o do sistema ou extrai o pacote do Ubuntu (sem root)
  local makensis
  makensis=$(command -v makensis || true)
  if [ -z "$makensis" ]; then
    mkdir -p "$CACHE/nsis-deb" "$CACHE/nsis"
    ls "$CACHE"/nsis-deb/*.deb >/dev/null 2>&1 || (cd "$CACHE/nsis-deb" && apt-get download nsis nsis-common)
    for f in "$CACHE"/nsis-deb/*.deb; do dpkg-deb -x "$f" "$CACHE/nsis"; done
    makensis="$CACHE/nsis/usr/bin/makensis"
    export NSISDIR="$CACHE/nsis/usr/share/nsis"
  fi
  local stage="$WORK/win"
  mkdir -p "$stage/bin" "$stage/service"
  stage_app "$stage"
  unzip -q -j "$CACHE/$name.zip" "$name/node.exe" -d "$stage"
  unzip -q -j "$CACHE/ffmpeg-win.zip" '*/bin/ffmpeg.exe' '*/bin/ffprobe.exe' '*/LICENSE.txt' -d "$stage/bin"
  cp "$CACHE/WinSW-x64.exe" "$stage/service/tvconnect-service.exe"
  cp build/windows/tvconnect-service.xml "$stage/service/"
  cp "$WORK/icon.ico" "$stage/"
  # o .nsi é UTF-8
  "$makensis" -V2 -INPUTCHARSET UTF8 -DVERSION="$VERSION" -DSTAGE="$stage" \
    -DOUT="$DIST/TVConnect-Setup-$VERSION.exe" build/windows/installer.nsi
}

[ "$TARGET" = windows ] || build_linux
[ "$TARGET" = linux ] || build_windows
ls -lh "$DIST"
