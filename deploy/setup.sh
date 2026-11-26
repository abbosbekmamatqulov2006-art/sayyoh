#!/usr/bin/env bash
# Sayyoh — Vultr serverga o'rnatish (Ubuntu 22.04/24.04). Root sifatida:
#   curl -fsSL https://raw.githubusercontent.com/<user>/sayyoh/main/deploy/setup.sh | bash -s <user>/sayyoh
# Qayta ishga tushirsangiz — kodni yangilab, qayta quradi (ma'lumotlar saqlanadi).
set -euo pipefail
REPO="${1:-abbosbekmamatqulov2006-art/sayyoh}"; DIR=/opt/sayyoh
[ -n "$REPO" ] || { echo "Foydalanish: bash setup.sh <github-user>/sayyoh"; exit 1; }

if ! command -v docker >/dev/null; then
  echo "== Docker o'rnatilmoqda"; curl -fsSL https://get.docker.com | sh
fi
apt-get install -y git >/dev/null 2>&1 || true
# Firewall faqat yoqilgan bo'lsa portlar ochiladi (serverdagi boshqa xizmatlarga tegmaymiz)
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
# 80/443 boshqa dastur (masalan nginx) band qilgan bo'lsa — Sayyoh 8080/8443 da ishlaydi
busy() { ss -ltn | grep -qE "[:.]$1\\s" && ! docker ps --filter name=deploy-caddy --format '{{.Ports}}' | grep -q ":$1->"; }
export HTTP_PORT=80 HTTPS_PORT=443
if busy 80; then
  for p in 8088 8090 8888 9080 9090 7080; do busy $p || { export HTTP_PORT=$p; break; }; done
  echo "80-port band — Sayyoh $HTTP_PORT-portda ochiladi"
fi
if busy 443; then for p in 8443 9443 7443; do busy $p || { export HTTPS_PORT=$p; break; }; done; fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow $HTTP_PORT/tcp >/dev/null; ufw allow $HTTPS_PORT/tcp >/dev/null; fi
# Kam xotirali serverda qurish to'xtab qolmasligi uchun 2 GB swap
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 1900 ] && ! swapon --show | grep -q .; then
  echo "== 2 GB swap qo'shilmoqda"; fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone "https://github.com/$REPO.git" "$DIR"; fi
cd "$DIR"

if [ ! -f .env ]; then
  echo "== Sozlamalar (kalitlar faqat shu serverda saqlanadi)"
  read -rp "Anthropic API kaliti (AI uchun, bo'sh qoldirsangiz AI o'chadi): " AK </dev/tty
  read -rp "Telegram bot tokeni (@BotFather, bo'sh = botsiz): " TG </dev/tty
  read -rp "Domen (masalan sayyoh.uz; hozircha yo'q bo'lsa Enter): " DOM </dev/tty
  IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
  BASE=${DOM:+https://$DOM}; BASE=${BASE:-http://$IP}
  cat > .env <<ENV
ANTHROPIC_API_KEY=$AK
TELEGRAM_BOT_TOKEN=$TG
ADMIN_TOKEN=$(openssl rand -hex 24)
PUBLIC_BASE_URL=$BASE
NODE_ENV=production
ENV
  cat > deploy/.env <<ENV
DB_PASSWORD=$(openssl rand -hex 16)
SITE=${DOM:+$DOM, www.$DOM}
ENV
  sed -i 's/^SITE=$/SITE=:80/' deploy/.env
  chmod 600 .env deploy/.env
fi

cd deploy
PROFILE=""; grep -q '^TELEGRAM_BOT_TOKEN=.\+' ../.env && PROFILE="--profile bot"
docker compose $PROFILE -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml stop caddy >/dev/null 2>&1 || true
docker compose $PROFILE -f docker-compose.prod.yml up -d caddy
URL=$(grep PUBLIC_BASE_URL ../.env | cut -d= -f2); [ "$HTTP_PORT" != 80 ] && URL="$URL:$HTTP_PORT"
echo; echo "== Tayyor: $URL"
echo "Admin token: $(grep ADMIN_TOKEN ../.env | cut -d= -f2)  (saqlab qo'ying)"
echo "Loglar: cd $DIR/deploy && docker compose logs -f api"
