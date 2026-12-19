#!/bin/zsh
set -eu
cd "${0:A:h}/.."
export PATH="$PWD/.local/tools/node-v22.14.0-darwin-arm64/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
if ! docker info >/dev/null 2>&1; then
  open -a Docker
  for i in {1..90}; do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
  docker info >/dev/null
fi

# Use the same prepared development environment as the ordinary tournament.
[[ -x node_modules/.bin/vite ]] || npm ci --ignore-scripts --no-audit --no-fund
files=(-f infra/compose/compose.yaml)
if [[ -f .local/compose.yaml ]]; then files+=(-f .local/compose.yaml); fi
demo_compose() {
  docker compose -p matigr-showcase "${files[@]}" -f infra/compose/showcase.yaml "$@"
}
node scripts/showcase-data.mjs
demo_compose config -q
for service in checking results appeals; do
  if ! docker image inspect "matigr-$service-api:v0" >/dev/null 2>&1; then
    demo_compose build "$service-api"
  fi
done

echo 'Готовлю новый показ. Данные обычного турнира сохранятся.'
demo_compose down --timeout 5
demo_compose up -d --no-build --wait --wait-timeout 180

label=local.matigr.showcase
if ! launchctl list "$label" >/dev/null 2>&1; then
  if curl -s --max-time 2 -o /dev/null http://127.0.0.1:5174/; then
    echo 'Порт 5174 занят другим приложением.'
    exit 1
  fi
  launchctl submit -l "$label" -o "$PWD/.local/showcase-web.log" -e "$PWD/.local/showcase-error.log" -- \
    /usr/bin/env CHECKING_API_TARGET=http://127.0.0.1:5201 RESULTS_API_TARGET=http://127.0.0.1:5202 \
    APPEALS_API_TARGET=http://127.0.0.1:5203 "$(command -v node)" "$PWD/node_modules/vite/bin/vite.js" \
    "$PWD/src/frontend/apps/web" --host 127.0.0.1 --port 5174 --strictPort
fi
node scripts/grade-showcase.mjs
node scripts/check-showcase.mjs
echo 'Демонстрация готова — http://127.0.0.1:5174/'
if [[ "${1:-}" != --no-open ]]; then open http://127.0.0.1:5174/; fi
