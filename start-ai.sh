#!/bin/sh
set -eu

if [ -z "${OPENAI_API_KEY:-}" ]; then
  if [ ! -t 0 ]; then
    printf '%s\n' 'OPENAI_API_KEYがありません。対話型ターミナルから npm run start:ai を実行してください。' >&2
    exit 1
  fi
  printf 'OpenAI API key (入力は表示されません): '
  stty -echo
  trap 'stty echo 2>/dev/null || true' 0 1 2 3 15
  IFS= read -r OPENAI_API_KEY
  stty echo
  trap - 0 1 2 3 15
  printf '\n'
  if [ -z "$OPENAI_API_KEY" ]; then
    printf '%s\n' 'APIキーが入力されていません。' >&2
    exit 1
  fi
  export OPENAI_API_KEY
fi

exec node "$(dirname "$0")/server.mjs"
