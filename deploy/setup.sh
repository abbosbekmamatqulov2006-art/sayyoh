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
# 80-port band bo'lsa ogohlantirish
if ss -ltn | grep -qE ':80\s' && ! docker ps --format '{{.Names}}' | grep -q caddy; then
  echo "DIQQAT: 80-portni boshqa dastur egallagan:"; ss -ltnp | grep -E ':80\s'; echo "Uni to'xtating yoki menga yozing."; exit 1
fi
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
echo; echo "== Tayyor: $(grep PUBLIC_BASE_URL ../.env | cut -d= -f2)"
echo "Admin token: $(grep ADMIN_TOKEN ../.env | cut -d= -f2)  (saqlab qo'ying)"
echo "Loglar: cd $DIR/deploy && docker compose logs -f api"
