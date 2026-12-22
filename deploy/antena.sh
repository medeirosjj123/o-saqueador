#!/bin/sh
# Installs or updates the antenna. Run as root from the project folder, with /etc/saqueador-antena.env filled.
# Everything stays under its own names: nothing else on the server is touched.
set -eu
[ -f src/antenna/main.ts ] || { echo "Rode de dentro da pasta do projeto."; exit 1; }
[ -f /etc/saqueador-antena.env ] || { echo "Falta /etc/saqueador-antena.env"; exit 1; }
base=/opt/saqueador-antena
mkdir -p $base/app
if [ ! -x $base/node/bin/node ]; then
  tmp=$(mktemp -d)
  url=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$url/SHASUMS256.txt" -o "$tmp/sums"
  file=$(awk 'index($2, "linux-x64.tar.xz") { print $2 }' "$tmp/sums")
  curl -fsSL "$url/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c - >/dev/null)
  mkdir -p $base/node
  tar -xJf "$tmp/$file" -C $base/node --strip-components=1
  rm -rf "$tmp"
fi
export PATH=$base/node/bin:$PATH
id saqueador-antena >/dev/null 2>&1 || useradd --system --home-dir /var/lib/saqueador-antena --shell /usr/sbin/nologin saqueador-antena
rm -rf $base/app/src
cp -R src package.json pnpm-lock.yaml $base/app/
[ -f pnpm-workspace.yaml ] && cp pnpm-workspace.yaml $base/app/
(cd $base/app && npx -y pnpm@10.15.0 install --prod --frozen-lockfile)
chmod -R a+rX $base
cp deploy/saqueador-antena.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q saqueador-antena
systemctl restart saqueador-antena
sleep 5
systemctl is-active --quiet saqueador-antena || { journalctl -u saqueador-antena -n 30 --no-pager; exit 1; }
