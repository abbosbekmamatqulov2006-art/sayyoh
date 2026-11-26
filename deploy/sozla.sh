#!/usr/bin/env bash
# Kalitlarni ko'rish/o'zgartirish:  bash /opt/sayyoh/deploy/sozla.sh
set -euo pipefail
cd /opt/sayyoh
st() { grep -qE "^$1=.+" .env && echo "bor" || echo "YO'Q"; }
echo "Hozirgi holat:  AI kaliti: $(st ANTHROPIC_API_KEY)   Telegram bot: $(st TELEGRAM_BOT_TOKEN)"
set_key() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
read -rp "Yangi Anthropic API kaliti (o'zgartirmaslik uchun Enter): " AK </dev/tty
[ -n "$AK" ] && set_key ANTHROPIC_API_KEY "$AK"
read -rp "Yangi Telegram bot tokeni (o'zgartirmaslik uchun Enter): " TG </dev/tty
[ -n "$TG" ] && set_key TELEGRAM_BOT_TOKEN "$TG"
echo "Hozirgi holat:  AI kaliti: $(st ANTHROPIC_API_KEY)   Telegram bot: $(st TELEGRAM_BOT_TOKEN)"
cd deploy
PROFILE=""; grep -qE '^TELEGRAM_BOT_TOKEN=.+' ../.env && PROFILE="--profile bot"
docker compose $PROFILE -f docker-compose.prod.yml up -d --force-recreate api $( [ -n "$PROFILE" ] && echo bot )
echo "Qayta ishga tushirildi."
