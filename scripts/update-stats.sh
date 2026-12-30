#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
repo_root="$(cd -- "${script_dir}/.." && pwd -P)"
assets_dir="${repo_root}/assets"

STATS_BASE_URL="${STATS_BASE_URL:-https://github-readme-stats-ten-iota-59.vercel.app}"
GITHUB_USERNAME="${GITHUB_USERNAME:-headironc}"

tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

fetch_card() {
  local output_name="$1"
  local endpoint_path="$2"
  local expected_marker="$3"
  shift 3

  local staged_file="${tmp_dir}/${output_name}"
  local url="${STATS_BASE_URL%/}${endpoint_path}"
  local -a curl_args=(
    --fail
    --silent
    --show-error
    --location
    --max-time 30
    --retry 3
    --retry-delay 3
    --retry-all-errors
    --get
    --output "${staged_file}"
  )

  local param
  for param in "$@"; do
    curl_args+=(--data-urlencode "${param}")
  done

  curl "${curl_args[@]}" "${url}"

  if [[ ! -s "${staged_file}" ]]; then
    echo "Error: downloaded empty response for ${output_name}" >&2
    return 1
  fi

  awk '
    {
      sub(/[ \t\r]+$/, "")
      lines[NR] = $0
    }
    END {
      last = NR
      while (last > 0 && lines[last] == "") {
        last--
      }
      for (i = 1; i <= last; i++) {
        print lines[i]
      }
    }
  ' "${staged_file}" > "${staged_file}.normalized"
  mv -f "${staged_file}.normalized" "${staged_file}"

  if ! grep -Fq "<svg" "${staged_file}" || ! grep -Fq "</svg>" "${staged_file}"; then
    echo "Error: response for ${output_name} is not a complete SVG document" >&2
    return 1
  fi

  if command -v xmllint >/dev/null 2>&1; then
    if ! xmllint --noout "${staged_file}"; then
      echo "Error: XML validation failed for ${output_name}" >&2
      return 1
    fi
  fi

  if grep -Fq 'data-testid="message"' "${staged_file}" || grep -Fiq 'Something went wrong' "${staged_file}"; then
    echo "Error: upstream returned an error card for ${output_name}" >&2
    return 1
  fi

  if ! grep -Fq "${expected_marker}" "${staged_file}"; then
    echo "Error: missing expected marker '${expected_marker}' in ${output_name}" >&2
    return 1
  fi
}

fetch_card "stats-light.svg" "/api" 'data-testid="rank-circle"' \
  "username=${GITHUB_USERNAME}" \
  "show_icons=true" \
  "theme=default" \
  "bg_color=ffffff" \
  "border_color=d0d7de"

fetch_card "stats-dark.svg" "/api" 'data-testid="rank-circle"' \
  "username=${GITHUB_USERNAME}" \
  "show_icons=true" \
  "theme=github_dark" \
  "bg_color=0d1117" \
  "border_color=30363d"

fetch_card "top-langs-light.svg" "/api/top-langs/" 'data-testid="lang-name"' \
  "username=${GITHUB_USERNAME}" \
  "layout=compact" \
  "langs_count=6" \
  "theme=default" \
  "bg_color=ffffff" \
  "border_color=d0d7de"

fetch_card "top-langs-dark.svg" "/api/top-langs/" 'data-testid="lang-name"' \
  "username=${GITHUB_USERNAME}" \
  "layout=compact" \
  "langs_count=6" \
  "theme=github_dark" \
  "bg_color=0d1117" \
  "border_color=30363d"

mkdir -p "${assets_dir}"
for card in stats-light.svg stats-dark.svg top-langs-light.svg top-langs-dark.svg; do
  mv -f "${tmp_dir}/${card}" "${assets_dir}/${card}"
done

echo "Updated static SVG cards in ${assets_dir}"
