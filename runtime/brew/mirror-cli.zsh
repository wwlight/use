# Homebrew mirror switcher (bash/zsh). Provides `brew mirror` and a brew() wrapper.

_brew_mirror_root() {
    printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/homebrew"
}

_brew_mirror_catalog_file() {
    printf '%s/mirrors.tsv\n' "$(_brew_mirror_root)"
}

_brew_mirror_config_file() {
    printf '%s/mirror.zsh\n' "$(_brew_mirror_root)"
}

_brew_mirror_helper_file() {
    printf '%s/mirror-cli.zsh\n' "$(_brew_mirror_root)"
}

# Remove obsolete helper copies that would shadow this file.
_brew_mirror_remove_legacy() {
    local path
    for path in \
        "${HOME}/.zsh/functions/brew-mirror.zsh" \
        "$(_brew_mirror_root)/manage.zsh" \
        "$(_brew_mirror_root)/brew-mirror.zsh"
    do
        [[ -e "$path" ]] || continue
        rm -f "$path" 2>/dev/null || return 1
    done
    return 0
}

_brew_mirror_quote() {
    printf '%q' "$1"
}

_brew_mirror_find_brew() {
    # Resolve the real Homebrew binary; ignore the brew() mirror wrapper.
    local candidate=""
    if [[ -n "${ZSH_VERSION:-}" ]]; then
        candidate=$(whence -p brew 2>/dev/null || true)
    elif [[ -n "${BASH_VERSION:-}" ]]; then
        candidate=$(type -P brew 2>/dev/null || true)
    else
        candidate=$(command -v brew 2>/dev/null || true)
    fi
    if [[ -n "$candidate" && "$candidate" != "brew" && -x "$candidate" ]]; then
        printf '%s\n' "$candidate"
        return 0
    fi
    for candidate in /opt/homebrew/bin/brew /usr/local/bin/brew; do
        if [[ -x "$candidate" ]]; then
            printf '%s\n' "$candidate"
            return 0
        fi
    done
    return 1
}

_brew_mirror_apply_shellenv() {
    local brew_path
    brew_path=$(_brew_mirror_find_brew) || return 0
    eval "$("$brew_path" shellenv)"
}

_brew_mirror_apply_env() {
    local config
    config=$(_brew_mirror_config_file) || return 1
    # shellenv first, then mirror exports.
    _brew_mirror_apply_shellenv
    [[ -r "$config" ]] || return 0
    # shellcheck disable=SC1090
    . "$config"
}

_brew_mirror_ensure_catalog() {
    local catalog header
    catalog=$(_brew_mirror_catalog_file) || return 1
    if [[ ! -r "$catalog" ]]; then
        printf 'brew mirror: catalog not found at %s\n' "$catalog" >&2
        return 1
    fi
    IFS= read -r header < "$catalog" || true
    header=${header%$'\r'}
    if [[ "$header" != '# use-homebrew-mirrors-v1' ]]; then
        printf 'brew mirror: unsupported catalog header in %s\n' "$catalog" >&2
        return 1
    fi
}

_brew_mirror_rows() {
    local catalog
    catalog=$(_brew_mirror_catalog_file) || return 1
    tail -n +2 "$catalog"
}

_brew_mirror_lookup() {
    local target="$1" id label api bottle git
    _brew_mirror_ensure_catalog || return 1
    while IFS=$'\t' read -r id label api bottle git || [[ -n "${id:-}" ]]; do
        [[ -z "${id:-}" || "$id" == \#* ]] && continue
        if [[ "$id" == "$target" ]]; then
            if [[ -z "$label" || -z "$api" || -z "$bottle" || -z "$git" ]]; then
                printf 'brew mirror: invalid catalog row for %s\n' "$id" >&2
                return 1
            fi
            printf '%s\t%s\t%s\t%s\t%s\n' "$id" "$label" "$api" "$bottle" "$git"
            return 0
        fi
    done < <(_brew_mirror_rows)
    return 1
}

_brew_mirror_ensure_profile() {
    local profile="${HOME}/.zprofile"
    local begin='# >>> use-homebrew'
    local end='# <<< use-homebrew'
    local brew_path
    brew_path=$(_brew_mirror_find_brew) || brew_path=''

    _brew_mirror_remove_legacy || true

    local tmp
    tmp=$(mktemp "${TMPDIR:-/tmp}/use-zprofile.XXXXXX") || return 1

    if [[ -f "$profile" ]]; then
        local begin_count end_count
        begin_count=$(grep -cF "$begin" "$profile" || true)
        end_count=$(grep -cF "$end" "$profile" || true)
        if [[ "$begin_count" -ne "$end_count" ]]; then
            rm -f "$tmp"
            printf 'brew mirror: incomplete %s markers in %s; refusing to modify\n' "$begin" "$profile" >&2
            return 1
        fi
        if [[ "$begin_count" -gt 1 ]]; then
            rm -f "$tmp"
            printf 'brew mirror: duplicate %s markers in %s; refusing to modify\n' "$begin" "$profile" >&2
            return 1
        fi

        awk -v begin="$begin" -v end="$end" '
            $0 == begin { managed = 1; next }
            $0 == end { managed = 0; next }
            !managed { print }
        ' "$profile" > "$tmp" || {
            rm -f "$tmp"
            return 1
        }
    fi

    {
        [[ ! -s "$tmp" ]] || printf '\n'
        printf '%s\n' "$begin"
        [[ -z "$brew_path" ]] || printf 'eval "$(%s shellenv)"\n' "$brew_path"
        # Portable refs — do not embed absolute $HOME paths (usernames) in .zprofile.
        printf '%s\n' '[[ -r "${XDG_CONFIG_HOME:-$HOME/.config}/homebrew/mirror.zsh" ]] && . "${XDG_CONFIG_HOME:-$HOME/.config}/homebrew/mirror.zsh"'
        printf '%s\n' '[[ -r "${XDG_CONFIG_HOME:-$HOME/.config}/homebrew/mirror-cli.zsh" ]] && . "${XDG_CONFIG_HOME:-$HOME/.config}/homebrew/mirror-cli.zsh"'
        printf '%s\n' "$end"
    } >> "$tmp"
    mv "$tmp" "$profile"
}

_brew_mirror_same_remote() {
    local a="${1%.git}" b="${2%.git}"
    [[ -n "$a" && "$a" == "$b" ]]
}

# Rewrite origin only when it is not already the official remote.
_brew_mirror_ensure_git_remote() {
    local remote="$1" brew_path repo current
    [[ -n "$remote" && "$remote" != "-" ]] || return 0
    brew_path=$(_brew_mirror_find_brew) || return 0
    repo=$("$brew_path" --repository 2>/dev/null) || return 0
    [[ -d "$repo/.git" ]] || return 0
    current=$(git -C "$repo" remote get-url origin 2>/dev/null || true)
    _brew_mirror_same_remote "$current" "$remote" && return 0
    git -C "$repo" remote set-url origin "$remote"
}

_brew_mirror_write_config() {
    local mirror="$1"
    local row id label api bottle git config tmp
    row=$(_brew_mirror_lookup "$mirror") || {
        printf 'Unknown Homebrew mirror: %s\n' "$mirror" >&2
        return 1
    }
    IFS=$'\t' read -r id label api bottle git <<< "$row"

    config=$(_brew_mirror_config_file) || return 1
    mkdir -p "${config%/*}" || return 1

    tmp=$(mktemp "${config}.XXXXXX") || return 1
    {
        printf '# Managed by brew mirror. Do not edit.\n'
        printf 'export USE_HOMEBREW_MIRROR=%q\n' "$id"
        if [[ "$id" == "official" || "$api" == "-" ]]; then
            printf '%s\n' \
                'unset HOMEBREW_API_DOMAIN' \
                'unset HOMEBREW_BOTTLE_DOMAIN' \
                'unset HOMEBREW_BREW_GIT_REMOTE'
        else
            printf 'export HOMEBREW_API_DOMAIN=%q\n' "$api"
            printf 'export HOMEBREW_BOTTLE_DOMAIN=%q\n' "$bottle"
            printf 'export HOMEBREW_BREW_GIT_REMOTE=%q\n' "$git"
        fi
    } > "$tmp"
    mv "$tmp" "$config"
    if [[ "$id" == "official" || "$api" == "-" ]]; then
        _brew_mirror_ensure_git_remote "$git" || return 1
    fi
}

_brew_mirror_persisted_id() {
    local config
    config=$(_brew_mirror_config_file) || return 0
    [[ -r "$config" ]] || return 0
    # shellcheck disable=SC1090
    (
        unset USE_HOMEBREW_MIRROR
        . "$config"
        printf '%s' "${USE_HOMEBREW_MIRROR:-}"
    )
}

_brew_mirror_status() {
    printf 'Active Homebrew mirror: %s\n' "${USE_HOMEBREW_MIRROR:-official}"
    printf '  API:    %s\n' "${HOMEBREW_API_DOMAIN:-https://formulae.brew.sh/api}"
    printf '  Bottle: %s\n' "${HOMEBREW_BOTTLE_DOMAIN:-https://ghcr.io/v2/homebrew/core}"
    printf '  Brew:   %s\n' "${HOMEBREW_BREW_GIT_REMOTE:-https://github.com/Homebrew/brew}"
}

_brew_mirror_can_prompt() {
    [[ -t 0 && -t 1 ]] && return 0
    { true </dev/tty; } 2>/dev/null
}

_brew_mirror_menu_cli() {
    local candidate dir=""
    local -a candidates=()
    candidates+=("$(_brew_mirror_root)/lib/mirror-menu.js")
    # Sibling of this sourced file (repo checkout / sync target).
    if [[ -n "${BASH_SOURCE[0]:-}" ]]; then
        dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    elif [[ -n "${ZSH_VERSION:-}" ]]; then
        # shellcheck disable=SC2296
        dir="$(cd "$(dirname "${(%):-%x}")" && pwd)"
    fi
    [[ -n "$dir" ]] && candidates+=("$dir/mirror-menu.js" "$dir/lib/mirror-menu.js")
    [[ -n "${USE_HOMEBREW_MIRROR_MENU:-}" ]] && candidates+=("$USE_HOMEBREW_MIRROR_MENU")
    for candidate in "${candidates[@]}"; do
        [[ -f "$candidate" ]] || continue
        printf '%s\n' "$candidate"
        return 0
    done
    return 1
}

# Interactive ↑↓ select via mirror-menu.js → menu-select.
_brew_mirror_select_interactive() {
    local menu_js active choice ec out
    active="${USE_HOMEBREW_MIRROR:-}"
    [[ -n "$active" ]] || active=$(_brew_mirror_persisted_id)

    _brew_mirror_ensure_catalog || return 1

    if ! _brew_mirror_can_prompt; then
        printf 'brew mirror: interactive selection requires a terminal\n' >&2
        return 1
    fi

    command -v node >/dev/null 2>&1 || {
        printf 'brew mirror: Node.js is required\n' >&2
        return 1
    }
    menu_js=$(_brew_mirror_menu_cli) || {
        printf 'brew mirror: mirror-menu.js not found\n' >&2
        return 1
    }

    # Do not capture node stdout; keep the TTY so the ↑↓ menu is visible.
    out=$(mktemp) || return 1
    MENU_SELECT_OUT="$out" node "$menu_js" "$(_brew_mirror_catalog_file)" "$active"
    ec=$?
    if (( ec != 0 )); then
        rm -f "$out"
        return "$ec"
    fi
    choice=$(tr -d '\r\n' <"$out" 2>/dev/null || true)
    rm -f "$out"
    [[ -n "$choice" ]] || return 130
    printf '%s\n' "$choice"
    return 0
}

_brew_mirror_apply() {
    local mirror="$1"
    _brew_mirror_remove_legacy || true
    _brew_mirror_write_config "$mirror" || return 1
    _brew_mirror_ensure_profile || return 1
    _brew_mirror_apply_env || return 1
}

_brew_mirror_cli() {
    local choice="${1:-}"
    if [[ "$choice" == "status" ]]; then
        _brew_mirror_status
        return
    fi
    if [[ "$choice" == "-h" || "$choice" == "--help" || "$choice" == "help" ]]; then
        printf '%s\n' \
            'Usage: brew mirror [<name>|official|status]' \
            '       brew mirror' \
            '↑↓ Select  Enter Confirm  Esc/Ctrl+C Cancel  Enter on * exits; * = active'
        return
    fi
    if (( $# > 1 )); then
        printf 'Usage: brew mirror [<name>|official|status]\n' >&2
        return 1
    fi

    if [[ -z "$choice" ]]; then
        if ! choice=$(_brew_mirror_select_interactive); then
            local ec=$?
            # mirror-menu.js already printed Canceled on 130
            return "$ec"
        fi
        local active
        active="${USE_HOMEBREW_MIRROR:-}"
        [[ -n "$active" ]] || active=$(_brew_mirror_persisted_id)
        # Already active: skip rewrite, still refresh profile/env.
        if [[ -n "$active" && "$choice" == "$active" ]]; then
            _brew_mirror_remove_legacy || true
            _brew_mirror_ensure_profile || return 1
            _brew_mirror_apply_env || return 1
            return 0
        fi
    fi

    _brew_mirror_lookup "$choice" >/dev/null || {
        printf 'Unknown Homebrew mirror: %s\n' "$choice" >&2
        return 1
    }

    _brew_mirror_apply "$choice" || return 1
    printf 'Homebrew mirror switched to %s\n' "$choice"
    _brew_mirror_status
}

# Intercept `brew mirror`; other subcommands call the real brew binary.
brew() {
    if [[ "${1:-}" == "mirror" ]]; then
        if (( $# > 2 )); then
            printf 'Usage: brew mirror [<name>|official|status]\n' >&2
            return 1
        fi
        _brew_mirror_cli "${2:-}"
        return $?
    fi
    local brew_bin
    brew_bin=$(_brew_mirror_find_brew) || {
        printf 'brew: Homebrew not found\n' >&2
        return 127
    }
    "$brew_bin" "$@"
}

# When this helper is sourced from .zprofile before .zshrc_core, drop the legacy
# override so the functions glob cannot reload the old implementation.
_brew_mirror_remove_legacy || true
