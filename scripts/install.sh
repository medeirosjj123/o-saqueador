#!/bin/sh
# Installs or updates O Saqueador on a Debian or Ubuntu server. Run as root from the project folder:
#   sh scripts/install.sh
# It keeps its own copy of Node in /opt/saqueador, so nothing else on the server changes version.
set -eu
[ "$(id -u)" = 0 ] || { echo "Rode como root."; exit 1; }
[ -f src/server.ts ] || { echo "Rode de dentro da pasta do projeto."; exit 1; }

case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) echo "Processador não suportado: $(uname -m)"; exit 1 ;;
esac

apt-get update -qq
apt-get install -y -qq curl xz-utils ca-certificates >/dev/null
mkdir -p /opt/saqueador/app
export PATH=/opt/saqueador/node/bin:$PATH

if [ ! -x /opt/saqueador/node/bin/node ]; then
  echo "Baixando o Node 24..."
  tmp=$(mktemp -d)
  base=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
  file=$(awk -v a="linux-$arch.tar.xz" 'index($2, a) { print $2 }' "$tmp/sums")
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c - >/dev/null)
  mkdir -p /opt/saqueador/node
  tar -xJf "$tmp/$file" -C /opt/saqueador/node --strip-components=1
  rm -rf "$tmp"
fi

id saqueador >/dev/null 2>&1 || useradd --system --home-dir /var/lib/saqueador --shell /usr/sbin/nologin saqueador

# Only the program is copied: never the local .dev.vars.
rm -rf /opt/saqueador/app/src /opt/saqueador/app/public /opt/saqueador/app/scripts
cp -R src public package.json pnpm-lock.yaml /opt/saqueador/app/
[ -f pnpm-workspace.yaml ] && cp pnpm-workspace.yaml /opt/saqueador/app/
mkdir -p /opt/saqueador/app/scripts
cp scripts/backup.sh /opt/saqueador/app/scripts/
(
  cd /opt/saqueador/app
  npx -y pnpm@10.15.0 install --prod --frozen-lockfile
)
chmod -R a+rX /opt/saqueador

if [ ! -f /etc/saqueador.env ]; then
  (umask 077; sed -e '/^DB_PATH=/d' -e '/^DEV=/d' -e '/^# DEV=/d' .dev.vars.example > /etc/saqueador.env)
  echo
  echo "Agora preencha /etc/saqueador.env (nano /etc/saqueador.env) e rode este script de novo."
  cp deploy/saqueador.service /etc/systemd/system/saqueador.service
  systemctl daemon-reload
  exit 0
fi

# The key that encrypts the WhatsApp sessions is made here, once, and never shown.
if ! grep -q '^WA_SECRET=.' /etc/saqueador.env; then
  sed -i '/^WA_SECRET=/d' /etc/saqueador.env
  echo "WA_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" >> /etc/saqueador.env
fi

cp deploy/saqueador.service /etc/systemd/system/saqueador.service
printf '#!/bin/sh\nexec runuser -u saqueador -- env BACKUP_DIR=/var/lib/saqueador/backups sh /opt/saqueador/app/scripts/backup.sh\n' > /etc/cron.daily/saqueador
chmod 755 /etc/cron.daily/saqueador
systemctl daemon-reload
systemctl enable -q saqueador
systemctl restart saqueador
sleep 3
systemctl is-active --quiet saqueador || { journalctl -u saqueador -n 30 --no-pager; exit 1; }
echo "O Saqueador está no ar em 127.0.0.1. Aponte o seu proxy para a porta."
