#!/bin/bash
set -e

REPO="https://github.com/wwlight/use.git"
REPO_ZIP="https://github.com/wwlight/use/archive/refs/heads/main.zip"
INSTALL_DIR="${USE_HOME:-${HOME}/Desktop/use}"
LOCAL_CHECKOUT=0
# File checkout uses this script's directory. curl | bash clones to INSTALL_DIR.
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  _script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [[ -f "$_script_dir/src/cli.js" && -f "$_script_dir/manifests/common.json" ]]; then
    INSTALL_DIR="$_script_dir"
    LOCAL_CHECKOUT=1
  fi
fi
ZIP_EXTRACT_NAME="use-main"
# Per-request timeout so a dead mirror fails fast instead of hanging.
CONNECT_TIMEOUT=15
MAX_TIMEOUT=15
# Abort a git transfer that stays under 1 B/s for 15s instead of hanging silently.
export GIT_HTTP_LOW_SPEED_LIMIT=1
export GIT_HTTP_LOW_SPEED_TIME=15
# BEGIN GENERATED GITHUB ACCEL
GITHUB_ACCEL_IDS=(
  "ghproxy"
  "ghproxy-net"
  "ghfast"
)
GITHUB_ACCEL_PREFIXES=(
  "https://gh-proxy.com/"
  "https://ghproxy.net/"
  "https://ghfast.top/"
)
# END GENERATED GITHUB ACCEL

detect_os() {
  # Git Bash / MSYS / Cygwin: uname is MINGW*|MSYS*|CYGWIN*; fall back to OSTYPE / OS.
  local uname_s
  uname_s="$(uname -s 2>/dev/null || true)"
  case "$uname_s" in
    Darwin)  echo "macos" ;;
    CYGWIN*|MINGW*|MSYS*) echo "windows" ;;
    Linux)   echo "linux" ;;
    *)
      case "${OSTYPE:-}" in
        msys*|cygwin*) echo "windows" ;;
        darwin*) echo "macos" ;;
        linux*) echo "linux" ;;
        *)
          if [ "${OS:-}" = "Windows_NT" ] || [ -n "${WINDIR:-}" ]; then
            echo "windows"
          else
            echo "unknown"
          fi
          ;;
      esac
      ;;
  esac
}

OS=$(detect_os)

use_color() { [[ -t 2 && -z "${NO_COLOR:-}" ]]; }
paint() {
  local color="$1" mark="$2" text="$3"
  if use_color; then
    printf "%b%s\033[0m %s\n" "$color" "$mark" "$text" >&2
  else
    printf "%s %s\n" "$mark" "$text" >&2
  fi
}
info()    { paint "\033[2m" "●" "$1"; }
note()    { paint "\033[34m" "●" "$1"; }
skip()    { paint "\033[2m" "○" "$1"; }
step()    { printf "\n" >&2; paint "\033[1;35m" "◇" "$1"; }
success() { paint "\033[32m" "✓" "$1"; }
warn()    { paint "\033[33m" "▲" "$1"; }
error()   { paint "\033[31m" "■" "$1"; exit 1; }

# Display paths under $HOME as ~/… (hide username); filesystem ops still use absolutes.
format_display_path() {
  local p="$1"
  local home="${HOME%/}"
  case "$p" in
    "$home") printf '~' ;;
    "$home"/*) printf '~/%s' "${p#"$home"/}" ;;
    *) printf '%s' "$p" ;;
  esac
}

# Run a command behind an inline spinner (only when stderr is a TTY).
# The spinner line is cleared when the command finishes, so callers can
# follow up with step/success/warn output on a fresh line.
spin() {
  local msg="$1"; shift
  local err rc
  err=$(mktemp "${TMPDIR:-/tmp}/use-spin.XXXXXX") || return 1
  if [[ ! -t 2 ]]; then
    info "$msg"
    "$@" >/dev/null 2>"$err"
    rc=$?
    if [[ $rc -ne 0 && -s "$err" ]]; then
      cat "$err" >&2
    fi
    rm -f "$err"
    return $rc
  fi
  local -a frames=("◒" "◐" "◓" "◑")
  local i=0 pid
  "$@" >/dev/null 2>"$err" &
  pid=$!
  if use_color; then printf '\033[?25l' >&2; fi
  while kill -0 "$pid" 2>/dev/null; do
    if use_color; then
      printf '\r\033[34m%s\033[0m %s' "${frames[$((i % ${#frames[@]}))]}" "$msg" >&2
    else
      printf '\r%s %s' "${frames[$((i % ${#frames[@]}))]}" "$msg" >&2
    fi
    i=$((i + 1))
    sleep 0.1
  done
  wait "$pid" 2>/dev/null
  rc=$?
  printf '\r\033[K' >&2
  if use_color; then printf '\033[?25h' >&2; fi
  if [[ $rc -ne 0 && -s "$err" ]]; then
    cat "$err" >&2
  fi
  rm -f "$err"
  return $rc
}

usage() {
  cat <<EOF
Usage: install.sh [lite|full]

  lite  Lite setup
  full  Full setup
  (omit to choose interactively during initialization)

Examples:
  curl -fsSL <url> | bash
  curl -fsSL <url> | bash -s -- lite
  curl -fsSL <url> | bash -s -- full
EOF
}

resolve_profile() {
  while [[ "${1:-}" == "--" ]]; do shift; done
  local arg="${1:-${USE_PROFILE:-}}"
  case "$arg" in
    ""|lite|full) echo "$arg" ;;
    --lite) echo lite ;;
    --full) echo full ;;
    *) error "Unknown argument: ${arg} (use lite or full)" ;;
  esac
}

# Normalize Git remotes for repository comparison.
strip_github_accel_prefix() {
  local url="$1" prefix
  for prefix in "${GITHUB_ACCEL_PREFIXES[@]}"; do
    case "$url" in
      "$prefix"*) printf '%s' "${url#"$prefix"}"; return ;;
    esac
  done
  printf '%s' "$url"
}

normalize_repo_url() {
  local u
  u=$(strip_github_accel_prefix "$1")
  while [ "${u%/}" != "$u" ]; do u="${u%/}"; done
  case "$u" in
    *.git) u="${u%.git}" ;;
  esac
  u="${u#https://}"
  u="${u#http://}"
  u="${u#ssh://git@}"
  u="${u#git@}"
  u="${u//://}"
  printf '%s' "$u"
}

is_same_remote_repo() {
  local dir="$1"
  [ -d "$dir/.git" ] || return 1
  local remote
  remote=$(git -C "$dir" remote get-url origin 2>/dev/null) || return 1
  [ "$(normalize_repo_url "$remote")" = "$(normalize_repo_url "$REPO")" ]
}

# Resolve USE_ACCEL=<id> (set by mirrored one-liners) to a known prefix.
resolve_accel_prefix() {
  local accel="${USE_ACCEL:-}" i
  [ -n "$accel" ] || return 0
  for i in "${!GITHUB_ACCEL_IDS[@]}"; do
    if [ "${GITHUB_ACCEL_IDS[$i]}" = "$accel" ]; then
      printf '%s' "${GITHUB_ACCEL_PREFIXES[$i]}"
      return 0
    fi
  done
}

github_repo_candidates() {
  local preferred prefix
  preferred=$(resolve_accel_prefix)
  if [ -n "$preferred" ]; then
    printf '%s%s\n' "$preferred" "$REPO"
  fi
  for prefix in "${GITHUB_ACCEL_PREFIXES[@]}"; do
    [ "$prefix" = "$preferred" ] && continue
    printf '%s%s\n' "$prefix" "$REPO"
  done
  printf '%s\n' "$REPO"
}

github_zip_candidates() {
  local preferred prefix
  preferred=$(resolve_accel_prefix)
  if [ -n "$preferred" ]; then
    printf '%s%s\n' "$preferred" "$REPO_ZIP"
  fi
  for prefix in "${GITHUB_ACCEL_PREFIXES[@]}"; do
    [ "$prefix" = "$preferred" ] && continue
    printf '%s%s\n' "$prefix" "$REPO_ZIP"
  done
  printf '%s\n' "$REPO_ZIP"
}

github_url_candidates() {
  local bare="$1" preferred prefix
  preferred=$(resolve_accel_prefix)
  if [ -n "$preferred" ]; then
    printf '%s%s\n' "$preferred" "$bare"
  fi
  for prefix in "${GITHUB_ACCEL_PREFIXES[@]}"; do
    [ "$prefix" = "$preferred" ] && continue
    printf '%s%s\n' "$prefix" "$bare"
  done
  printf '%s\n' "$bare"
}

download_zip_repo() {
  local target="$1" url tmp zipfile parent host
  parent=$(dirname "$target")
  mkdir -p "$parent"
  tmp=$(mktemp -d "${parent}/use-zip.XXXXXX") || return 1
  zipfile="${tmp}/use-main.zip"

  while IFS= read -r url; do
    [ -n "$url" ] || continue
    host=${url#*://}
    host=${host%%/*}
    rm -f "$zipfile"
    if ! spin "Downloading $host ..." curl -fsSL --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIMEOUT" -o "$zipfile" "$url"; then
      continue
    fi
    if ! spin "Extracting $ZIP_EXTRACT_NAME ..." unzip -q "$zipfile" -d "$tmp"; then
      continue
    fi
    if [ ! -d "${tmp}/${ZIP_EXTRACT_NAME}" ]; then
      continue
    fi
    rm -rf "$target"
    mv "${tmp}/${ZIP_EXTRACT_NAME}" "$target"
    rm -rf "$tmp"
    success "Extracted repository to $(format_display_path "$target")"
    return 0
  done < <(github_zip_candidates)

  rm -rf "$tmp"
  return 1
}

clone_repo() {
  local target="$1" url host
  if ! command -v git >/dev/null 2>&1; then
    return 1
  fi
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    host=${url#*://}
    host=${host%%/*}
    rm -rf "$target"
    if spin "Cloning $host ..." git -c http.connectTimeout="$CONNECT_TIMEOUT" clone --depth=1 "$url" "$target"; then
      success "Cloned repository to $(format_display_path "$target")"
      return 0
    fi
  done < <(github_repo_candidates)
  return 1
}

convert_zip_checkout() {
  local target="$1"
  command -v git >/dev/null 2>&1 || return 0
  [ -d "$target/.git" ] && return 0
  git -C "$target" init >/dev/null 2>&1 || return 1
  git -C "$target" remote add origin "$REPO" >/dev/null 2>&1 || return 1
}

fetch_repo() {
  local target="$1"
  if download_zip_repo "$target"; then
    convert_zip_checkout "$target" || true
    return 0
  fi
  warn "Zip download failed; falling back to git clone..."
  if clone_repo "$target"; then
    return 0
  fi
  rm -rf "$target"
  error "Failed to fetch repository (zip and git clone both failed). Try another USE_ACCEL mirror or check the network."
}

update_repo() {
  local target="$1" url host
  if ! command -v git >/dev/null 2>&1; then
    error "Git is required to update an existing repository checkout"
  fi
  # Old checkouts have no command file. A real failure still falls back, with its error visible.
  if [ ! -f "$target/src/commands/repo-update.js" ]; then
    warn "repo-update unavailable in this checkout; using legacy update..."
  elif node "$target/src/cli.js" repo-update "$target"; then
    return 0
  else
    if [ -n "$(git -C "$target" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
      error "Checkout has uncommitted changes; commit or stash them before update"
    fi
    warn "repo-update failed; using legacy update..."
  fi
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    host=${url#*://}
    host=${host%%/*}
    git -C "$target" remote set-url origin "$url" || continue
    if spin "Syncing $host ..." git -C "$target" -c http.connectTimeout="$CONNECT_TIMEOUT" fetch origin main; then
      if [ -n "$(git -C "$target" status --porcelain --untracked-files=no)" ]; then
        error "Checkout has uncommitted changes; commit or stash them before update"
      fi
      git -C "$target" reset --hard origin/main || error "Failed to reset local repository"
      success "Repository synced with origin/main"
      return 0
    fi
  done < <(github_repo_candidates)
  error "Failed to fetch remote repository"
}

next_timestamped_dir() {
  local base="$1"
  local ts target
  ts=$(date +%Y%m%d%H%M%S)
  target="${base}${ts}"
  while [ -e "$target" ]; do
    sleep 1
    ts=$(date +%Y%m%d%H%M%S)
    target="${base}${ts}"
  done
  printf '%s' "$target"
}

ensure_repo() {
  if [ "$LOCAL_CHECKOUT" = 1 ]; then
    return
  fi
  local target="$INSTALL_DIR"

  if [ ! -e "$target" ]; then
    INSTALL_DIR="$target"
    step "Fetching repository to $(format_display_path "$INSTALL_DIR")"
    fetch_repo "$INSTALL_DIR"
    return
  fi

  if [ -f "$target/manifests/common.json" ] && [ ! -d "$target/.git" ]; then
    convert_zip_checkout "$target" || true
  fi

  if is_same_remote_repo "$target"; then
    INSTALL_DIR="$target"
    step "Updating repository at $(format_display_path "$INSTALL_DIR")"
    update_repo "$INSTALL_DIR"
    return
  fi

  target=$(next_timestamped_dir "$INSTALL_DIR")
  INSTALL_DIR="$target"
  step "Fetching repository to $(format_display_path "$INSTALL_DIR")"
  fetch_repo "$INSTALL_DIR"
}

ensure_node() {
  if [ -d "${HOME}/.vite-plus/bin" ]; then
    export PATH="${HOME}/.vite-plus/bin:${PATH}"
  fi

  if ! command -v node >/dev/null 2>&1; then
    info "Node.js was not found."
    if [[ ! -c /dev/tty ]]; then
      error "Node.js is required. Install vite-plus (includes Node) or Node itself, then rerun:
  curl -fsSL https://vite.plus | bash
  # or: https://nodejs.org/"
    fi

    printf '\nInstall Node.js via vite-plus? (https://vite.plus)\n' >/dev/tty
    printf '  Y / Enter  install vite-plus (manages Node)\n' >/dev/tty
    printf '  N          cancel\n' >/dev/tty
    printf 'Proceed: ' >/dev/tty
    local answer
    IFS= read -r answer </dev/tty || answer=n
    case "$answer" in
      n|N|no|NO)
        error "Node.js is required. Install from https://vite.plus or https://nodejs.org/, then rerun."
        ;;
    esac

    info "Installing Node.js via vite-plus..."
    export VP_NODE_MANAGER=yes
    local url script
    while IFS= read -r url; do
      [ -n "$url" ] || continue
      info "Trying vite-plus installer: $url"
      if ! script=$(curl -fsSL --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIMEOUT" "$url"); then
        warn "vite-plus installer fetch failed: $url"
        continue
      fi
      case "$script" in
        *setup_node_manager*) ;;
        *) warn "Response does not look like the vite-plus installer"; continue ;;
      esac
      if printf '%s\n' "$script" | bash; then
        [ -d "${HOME}/.vite-plus/bin" ] && export PATH="${HOME}/.vite-plus/bin:${PATH}"
        if command -v node >/dev/null 2>&1; then
          break
        fi
        error "vite-plus finished but node is unavailable in this session; open a new terminal and rerun"
      fi
      warn "vite-plus installer failed: $url"
    done < <(github_url_candidates "https://raw.githubusercontent.com/voidzero-dev/vite-plus/main/packages/cli/install.sh")
  fi

  if ! command -v node >/dev/null 2>&1; then
    error "Failed to install Node.js via vite-plus. Install manually from https://vite.plus or https://nodejs.org/, then rerun."
  fi
  local major
  major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
  if [ "${major:-0}" -lt 18 ]; then
    error "Node.js >= 18 is required (found $(node -v))"
  fi
  info "Using Node $(node -v)"
}

run_cli() {
  node "$INSTALL_DIR/src/cli.js" "$@"
}

install_macos() {
  local profile="$1"
  ensure_node
  ensure_repo
  cd "$INSTALL_DIR"

  # curl|bash pipes stdin; menus still talk to /dev/tty when present.
  if [[ -c /dev/tty ]]; then
    export SYNC_INTERACTIVE=1
  fi
  run_cli pm

  # pm already deployed helpers; runtime helpers are not part of config sync.
  export USE_INSTALLER=1
  if [ -n "$profile" ]; then
    run_cli init -- "$profile"
  else
    run_cli init
  fi
  unset USE_INSTALLER

  run_cli register

  printf '\n' >&2
  success "Installation complete. The system is ready."
  # curl | bash runs in a subshell; start an interactive shell through /dev/tty.
  if [[ -c /dev/tty ]] && [[ -t 2 ]]; then
    exec "${SHELL:-/bin/zsh}" -l </dev/tty >/dev/tty 2>/dev/tty
  fi
}

case "${1:-}" in
  -h|--help|help) usage; exit 0 ;;
esac

case "$OS" in
  windows)
    error "Windows detected. Use PowerShell instead:
  irm https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex"
    ;;
  linux) error "Linux is not currently supported" ;;
  unknown) error "Unsupported operating system: $(uname -s 2>/dev/null || echo unknown)" ;;
esac

PROFILE=$(resolve_profile "$@")

case "$OS" in
  macos) install_macos "$PROFILE" ;;
  *)     error "Unsupported operating system: $(uname -s 2>/dev/null || echo unknown)" ;;
esac
