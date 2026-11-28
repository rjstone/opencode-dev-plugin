#!/usr/bin/env bash
# shellcheck disable=SC2317  # the last line is a safety net: main exits by itself
# Report (or, with --apply, fix) drift between this plugin repo and the template it was made from.
# Usage: bash scripts/template-drift.sh [--apply] [TEMPLATE_DIR]   (run from the plugin repo's root)
# The list of files is the template's scripts/template-files.txt. A line is "PATH" (the whole
# file) or "PATH :: MARKER" (from the first line containing MARKER to the end of the file).
# A "?" before a whole-file PATH marks it optional: skipped while the plugin has no such file.
# Report mode always exits 0, so CI can run it as a non-blocking step.
set -u

# Everything is inside main, and the last line runs it, so bash has parsed the whole script
# before --apply can replace this file.
main() {

  TEMPLATE_REPO="rjstone/harness-plugin-template"
  TEMPLATE_URL="https://github.com/$TEMPLATE_REPO"
  CLONE_URL="${TEMPLATE_DRIFT_URL:-$TEMPLATE_URL}"

  apply=0
  template_dir=""
  for arg in "$@"; do
    case "$arg" in
      --apply) apply=1 ;;
      -*) echo "usage: template-drift.sh [--apply] [TEMPLATE_DIR]" >&2; exit 2 ;;
      *) template_dir="$arg" ;;
    esac
  done

  strip_url() {
    local u="${1%/}"
    u="${u%.git}"
    printf '%s' "${u%/}"
  }

  repository=""
  if [ -f plugin.config.json ]; then
    repository="$(node -e 'try{const r=JSON.parse(require("fs").readFileSync("plugin.config.json","utf8")).repository;process.stdout.write(typeof r==="string"?r:"")}catch{}' 2>/dev/null)"
  fi
  if [ -n "$repository" ] && [ "$(strip_url "$repository")" = "$(strip_url "$TEMPLATE_URL")" ]; then
    echo "template-drift: this is the template; nothing to compare"
    exit 0
  fi

  if [ -z "$template_dir" ]; then
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    if ! git clone --depth 1 --quiet "$CLONE_URL" "$tmp/template" >/dev/null 2>&1; then
      echo "template-drift: could not fetch the template"
      [ "$apply" -eq 1 ] && exit 1
      exit 0
    fi
    template_dir="$tmp/template"
  fi

  list="$template_dir/scripts/template-files.txt"
  if [ ! -f "$list" ]; then
    echo "template-drift: could not fetch the template"
    [ "$apply" -eq 1 ] && exit 1
    exit 0
  fi

  trim() {
    local s="$1"
    s="${s#"${s%%[![:space:]]*}"}"
    s="${s%"${s##*[![:space:]]}"}"
    printf '%s' "$s"
  }

  paths=()
  markers=()
  optionals=()
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    case "$line" in '' | '#'*) continue ;; esac
    optional=0
    if [ "${line:0:1}" = "?" ]; then
      optional=1
      line="$(trim "${line:1}")"
    fi
    path="$line"
    marker=""
    if [[ "$line" == *' :: '* ]]; then
      path="$(trim "${line%% :: *}")"
      marker="$(trim "${line#* :: }")"
    fi
    case "$path" in
      /* | *..*)
        echo "template-files.txt: bad path \"$path\"" >&2
        exit 1
        ;;
    esac
    paths+=("$path")
    markers+=("$marker")
    optionals+=("$optional")
  done <"$list"

  total=${#paths[@]}
  differ=0
  applied=0
  failed=0

  # Print a finding: a plain line, or a GitHub Actions warning annotation.
  report() { # path text
    if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
      echo "::warning file=$1::$2 ($TEMPLATE_REPO)"
    else
      echo "$2"
    fi
  }

  # Line number of the first line of FILE containing MARKER (empty if none).
  marker_line() {
    grep -nF -m1 -e "$2" "$1" 2>/dev/null | head -n1 | cut -d: -f1
  }

  # Write stdin to PATH through a temporary file in the same directory, then move it into place,
  # so a running script is never overwritten in place (bash reads a script as it runs).
  put_file() { # path
    local dir tmp
    dir="$(dirname "$1")"
    mkdir -p "$dir" || return 1
    [ -d "$1" ] && return 1
    tmp="$(mktemp "$dir/.drift.XXXXXX")" || return 1
    if [ -f "$1" ]; then cp -p "$1" "$tmp" 2>/dev/null; else chmod 644 "$tmp"; fi
    if cat >"$tmp" && mv -f "$tmp" "$1"; then return 0; fi
    rm -f "$tmp"
    return 1
  }

  # Apply: write stdin to PATH and say so, or say it failed.
  apply_file() { # path note
    if put_file "$1"; then
      applied=$((applied + 1))
      echo "updated $1$2"
    else
      echo "$1: could not write" >&2
      failed=1
    fi
  }

  for i in "${!paths[@]}"; do
    path="${paths[$i]}"
    marker="${markers[$i]}"
    src="$template_dir/$path"
    if [ "${optionals[$i]}" = 1 ] && [ -z "$marker" ] && [ ! -f "$path" ]; then
      total=$((total - 1))
      continue
    fi
    if [ ! -f "$src" ]; then
      differ=$((differ + 1))
      report "$path" "$path: not in the template"
      [ "$apply" -eq 1 ] && failed=1
      continue
    fi

    if [ -z "$marker" ]; then
      if [ -f "$path" ] && cmp -s "$src" "$path"; then continue; fi
      differ=$((differ + 1))
      if [ "$apply" -eq 1 ]; then
        apply_file "$path" "" <"$src"
      elif [ -f "$path" ]; then
        report "$path" "$path differs from the template"
      else
        report "$path" "$path is missing"
      fi
      continue
    fi

    tn="$(marker_line "$src" "$marker")"
    if [ -z "$tn" ]; then
      differ=$((differ + 1))
      report "$path" "$path: marker \"$marker\" not found in the template"
      [ "$apply" -eq 1 ] && failed=1
      continue
    fi
    if [ ! -f "$path" ]; then
      differ=$((differ + 1))
      if [ "$apply" -eq 1 ]; then
        apply_file "$path" "" <"$src"
      else
        report "$path" "$path is missing"
      fi
      continue
    fi
    ln="$(marker_line "$path" "$marker")"
    if [ -z "$ln" ]; then
      differ=$((differ + 1))
      if [ "$apply" -eq 1 ]; then
        echo "$path: marker \"$marker\" not found" >&2
        failed=1
      else
        report "$path" "$path: marker \"$marker\" not found"
      fi
      continue
    fi
    if [ "$(tail -n +"$tn" "$src")" = "$(tail -n +"$ln" "$path")" ]; then continue; fi
    differ=$((differ + 1))
    if [ "$apply" -eq 1 ]; then
      apply_file "$path" " (below the marker)" < <(head -n "$((ln - 1))" "$path"; tail -n +"$tn" "$src")
    else
      report "$path" "$path differs from the template below the marker"
    fi
  done

  if [ "$apply" -eq 1 ]; then
    echo "template-drift: applied $applied of $total"
    exit "$failed"
  fi
  echo "template-drift: $differ of $total differ"
  exit 0
}

main "$@"; exit $?
