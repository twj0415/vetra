#!/bin/sh

set -eu

if [ "$#" -ne 1 ]; then
    echo "usage: $0 PUBLIC_SOURCE_DIRECTORY" >&2
    exit 64
fi

root=${1%/}
if command -v cygpath >/dev/null 2>&1; then
    root=$(cygpath -u "$root")
fi
if [ ! -d "$root" ]; then
    echo "public source directory does not exist: $root" >&2
    exit 66
fi

failed=0

report_forbidden() {
    echo "forbidden public-release path: $1" >&2
    failed=1
}

for required_file in README.md LICENSE NOTICE backend/go.mod web/package.json; do
    if [ ! -f "$root/$required_file" ]; then
        echo "missing required public-release file: $required_file" >&2
        failed=1
    fi
done

find "$root" -mindepth 1 \( -path "$root/.git" -o -path "$root/.git/*" \) -prune -o -print | while IFS= read -r path; do
    relative=${path#"$root"/}
    case "$relative" in
        build|libtv|output|docs/prototypes|docs/prototypes/*|website/archive|website/archive/*|web/test/.local-workspace-stale-*|web/test/.timeline-persist-http-*)
            printf '%s\n' "$relative"
            continue
            ;;
    esac
    case "/$relative/" in
        */.local/*|*/.claude/*|*/dist/*|*/node_modules/*|*/__pycache__/*|*/docs/release-evidence/*|*/.worktrees/*|*/.playwright-mcp/*|*/web/.playwright/*|*/artifacts/*|*/test-evidence/*|*/data/*|*/backend/data/*|*/backend/cmd/desktop/*|*/desktop/src-tauri/target/*|*/desktop/src-tauri/gen/*)
            printf '%s\n' "$relative"
            ;;
    esac
done > "${TMPDIR:-/tmp}/vetra-public-audit-forbidden-$$"

while IFS= read -r relative; do
    [ -n "$relative" ] && report_forbidden "$relative"
done < "${TMPDIR:-/tmp}/vetra-public-audit-forbidden-$$"
rm -f "${TMPDIR:-/tmp}/vetra-public-audit-forbidden-$$"

find "$root" \( -path "$root/.git" -o -path "$root/.git/*" \) -prune -o -type f -print | while IFS= read -r path; do
    relative=${path#"$root"/}
    basename=${relative##*/}
    case "$relative" in
        backend/server|backend/desktop|plugin-packages/*.vetra-plugin|web/package.json.md5)
            printf '%s\n' "$relative"
            continue
            ;;
    esac
    case "$basename" in
        .env|.env.*|.settings-key|agent_host_token|agent_owner_token|*.db|*.db-*|*.sqlite|*.sqlite3|*.log|*.app|*.dmg|*.p12|*.mobileprovision|*.pem|*.key|*.tsbuildinfo)
            [ "$basename" != '.env.example' ] || continue
            printf '%s\n' "$relative"
            ;;
    esac
done > "${TMPDIR:-/tmp}/vetra-public-audit-files-$$"

while IFS= read -r relative; do
    [ -n "$relative" ] && report_forbidden "$relative"
done < "${TMPDIR:-/tmp}/vetra-public-audit-files-$$"
rm -f "${TMPDIR:-/tmp}/vetra-public-audit-files-$$"

if grep -RIEIl \
    --exclude='bun.lock' \
    --exclude-dir='.git' \
    --exclude='*.png' --exclude='*.jpg' --exclude='*.jpeg' --exclude='*.gif' \
    --exclude='*.wasm' --exclude='*.mp4' \
    'BEGIN (RSA|OPENSSH|EC|DSA) PRIVATE KEY|(^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}' \
    "$root" > "${TMPDIR:-/tmp}/vetra-public-audit-secrets-$$" 2>/dev/null; then
    while IFS= read -r path; do
        report_forbidden "possible secret: ${path#"$root"/}"
    done < "${TMPDIR:-/tmp}/vetra-public-audit-secrets-$$"
fi
rm -f "${TMPDIR:-/tmp}/vetra-public-audit-secrets-$$"

if grep -RIEIl \
    --exclude-dir='.git' \
    --exclude='*.png' --exclude='*.jpg' --exclude='*.jpeg' --exclude='*.gif' \
    --exclude='*.wasm' --exclude='*.mp4' \
    '/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/' \
    "$root" > "${TMPDIR:-/tmp}/vetra-public-audit-paths-$$" 2>/dev/null; then
    while IFS= read -r path; do
        report_forbidden "absolute developer path: ${path#"$root"/}"
    done < "${TMPDIR:-/tmp}/vetra-public-audit-paths-$$"
fi
rm -f "${TMPDIR:-/tmp}/vetra-public-audit-paths-$$"

if [ "$failed" -ne 0 ]; then
    exit 1
fi

echo "public release audit passed: $root"
