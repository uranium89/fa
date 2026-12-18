#!/bin/sh
set -eu

FA_REPO="${FA_REPO:-uranium89/fa}"
FA_VERSION="${FA_VERSION:-}"
FA_RELEASE_BASE_URL="${FA_RELEASE_BASE_URL:-}"
FA_INSTALL_DIR="${FA_INSTALL_DIR:-$HOME/.fa}"
FA_BIN_DIR="${FA_BIN_DIR:-$HOME/.local/bin}"
FA_NODE_VERSION="${FA_NODE_VERSION:-22.19.0}"
FA_SKIP_PATH_UPDATE="${FA_SKIP_PATH_UPDATE:-0}"
FROM_SOURCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --from-source)
      FROM_SOURCE=1
      shift
      ;;
    --version)
      if [ $# -lt 2 ]; then
        echo "Error: --version requires a value" >&2
        exit 1
      fi
      FA_VERSION="$2"
      shift 2
      ;;
    -h|--help)
      cat <<'EOF'
Install fa CLI (macOS / Linux)

Usage:
  curl -fsSL https://raw.githubusercontent.com/uranium89/fa/main/install.sh | sh
  sh install.sh [--version <version>] [--from-source]

Environment variables:
  FA_REPO               GitHub repo (default: uranium89/fa)
  FA_VERSION            Specific version tag without leading 'v' (default: latest release)
  FA_RELEASE_BASE_URL   Override base URL (or file:// path) for release tarballs
  FA_INSTALL_DIR        Install root (default: ~/.fa)
  FA_BIN_DIR            Shim directory (default: ~/.local/bin)
  FA_NODE_VERSION       Node.js fallback version if system node < 22.19.0 (default: 22.19.0)
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

log() {
  printf '%s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

download_file() {
  url="$1"
  dest="$2"
  case "$url" in
    file://*)
      local_src="${url#file://}"
      cp "$local_src" "$dest"
      ;;
    http://*|https://*)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$url" -o "$dest"
      elif command -v wget >/dev/null 2>&1; then
        wget -qO "$dest" "$url"
      else
        fail "Neither curl nor wget is available."
      fi
      ;;
    *)
      fail "Unsupported URL scheme: $url"
      ;;
  esac
}

fetch_text() {
  url="$1"
  case "$url" in
    file://*)
      cat "${url#file://}"
      ;;
    http://*|https://*)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$url"
      elif command -v wget >/dev/null 2>&1; then
        wget -qO- "$url"
      else
        fail "Neither curl nor wget is available."
      fi
      ;;
    *)
      fail "Unsupported URL scheme: $url"
      ;;
  esac
}

version_gte_22_19() {
  ver="${1#v}"
  major=$(printf '%s' "$ver" | awk -F. '{print $1 + 0}')
  minor=$(printf '%s' "$ver" | awk -F. '{print $2 + 0}')
  if [ "$major" -gt 22 ]; then
    return 0
  fi
  if [ "$major" -eq 22 ] && [ "$minor" -ge 19 ]; then
    return 0
  fi
  return 1
}

sha256_verify() {
  expected="$1"
  file_path="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$file_path" | awk '{print $1}')
  elif command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 "$file_path" | awk '{print $1}')
  else
    fail "Neither sha256sum nor shasum is available to verify download integrity."
  fi
  if [ "$actual" != "$expected" ]; then
    fail "SHA-256 mismatch for $file_path (expected $expected, got $actual)"
  fi
}

ensure_node() {
  if command -v node >/dev/null 2>&1; then
    sys_ver=$(node -v 2>/dev/null || true)
    if [ -n "$sys_ver" ] && version_gte_22_19 "$sys_ver"; then
      command -v node
      return 0
    fi
  fi

  runtime_node="$FA_INSTALL_DIR/runtime/node/bin/node"
  if [ -x "$runtime_node" ]; then
    rt_ver=$("$runtime_node" -v 2>/dev/null || true)
    if [ -n "$rt_ver" ] && version_gte_22_19 "$rt_ver"; then
      printf '%s\n' "$runtime_node"
      return 0
    fi
  fi

  uname_s=$(uname -s)
  uname_m=$(uname -m)
  case "$uname_s" in
    Darwin) node_os="darwin" ;;
    Linux) node_os="linux" ;;
    *) fail "Unsupported OS for automatic Node.js install: $uname_s" ;;
  esac
  case "$uname_m" in
    x86_64|amd64) node_arch="x64" ;;
    arm64|aarch64) node_arch="arm64" ;;
    *) fail "Unsupported architecture for automatic Node.js install: $uname_m" ;;
  esac

  node_tar="node-v${FA_NODE_VERSION}-${node_os}-${node_arch}.tar.gz"
  node_url="https://nodejs.org/dist/v${FA_NODE_VERSION}/${node_tar}"
  log "Installing Node.js v${FA_NODE_VERSION} into $FA_INSTALL_DIR/runtime/node..."
  node_tmp="$TMP_DIR/$node_tar"
  download_file "$node_url" "$node_tmp"

  mkdir -p "$FA_INSTALL_DIR/runtime"
  rm -rf "$FA_INSTALL_DIR/runtime/node.tmp"
  mkdir -p "$FA_INSTALL_DIR/runtime/node.tmp"
  tar -xzf "$node_tmp" -C "$FA_INSTALL_DIR/runtime/node.tmp" --strip-components=1
  rm -rf "$FA_INSTALL_DIR/runtime/node"
  mv "$FA_INSTALL_DIR/runtime/node.tmp" "$FA_INSTALL_DIR/runtime/node"

  printf '%s\n' "$FA_INSTALL_DIR/runtime/node/bin/node"
}

resolve_latest_version() {
  if [ -n "$FA_VERSION" ]; then
    printf '%s\n' "${FA_VERSION#v}"
    return 0
  fi
  api_url="https://api.github.com/repos/${FA_REPO}/releases/latest"
  json=$(fetch_text "$api_url" 2>/dev/null || true)
  if [ -z "$json" ]; then
    return 1
  fi
  tag=$(printf '%s' "$json" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  if [ -z "$tag" ]; then
    return 1
  fi
  printf '%s\n' "${tag#v}"
}

install_from_release() {
  ver="$1"
  base_url="$FA_RELEASE_BASE_URL"
  if [ -z "$base_url" ]; then
    base_url="https://github.com/${FA_REPO}/releases/download/v${ver}"
  fi
  tar_name="fa-v${ver}.tar.gz"
  tar_url="${base_url%/}/${tar_name}"
  sums_url="${base_url%/}/SHA256SUMS.txt"

  log "Downloading fa v${ver}..."
  download_file "$tar_url" "$TMP_DIR/$tar_name"
  download_file "$sums_url" "$TMP_DIR/SHA256SUMS.txt"

  expected_sha=$(grep " ${tar_name}\$" "$TMP_DIR/SHA256SUMS.txt" | awk '{print $1}' | head -n 1 || true)
  if [ -z "$expected_sha" ]; then
    fail "Could not find checksum for ${tar_name} in SHA256SUMS.txt"
  fi
  sha256_verify "$expected_sha" "$TMP_DIR/$tar_name"

  mkdir -p "$FA_INSTALL_DIR"
  rm -rf "$FA_INSTALL_DIR/app.tmp"
  mkdir -p "$FA_INSTALL_DIR/app.tmp"
  tar -xzf "$TMP_DIR/$tar_name" -C "$FA_INSTALL_DIR/app.tmp" --strip-components=1
  rm -rf "$FA_INSTALL_DIR/app"
  mv "$FA_INSTALL_DIR/app.tmp" "$FA_INSTALL_DIR/app"
}

install_from_source() {
  node_bin="$1"
  command -v git >/dev/null 2>&1 || fail "git is required for source installation."
  node_dir=$(dirname "$node_bin")
  PATH="$node_dir:$PATH"
  export PATH

  src_dir="$TMP_DIR/fa-src"
  log "Cloning https://github.com/${FA_REPO}.git (main)..."
  git clone --depth 1 "https://github.com/${FA_REPO}.git" "$src_dir"

  cd "$src_dir"
  if command -v pnpm >/dev/null 2>&1; then
    pnpm install --frozen-lockfile --ignore-scripts
    pnpm run build
    pnpm prune --prod
  elif command -v npm >/dev/null 2>&1; then
    npm install --ignore-scripts
    npm run build
    npm prune --omit=dev
  else
    fail "pnpm or npm is required to build from source."
  fi

  mkdir -p "$FA_INSTALL_DIR"
  rm -rf "$FA_INSTALL_DIR/app.tmp"
  mkdir -p "$FA_INSTALL_DIR/app.tmp"
  cp -R dist skills package.json README.md LICENSE node_modules "$FA_INSTALL_DIR/app.tmp/"
  rm -rf "$FA_INSTALL_DIR/app"
  mv "$FA_INSTALL_DIR/app.tmp" "$FA_INSTALL_DIR/app"
}

update_shell_path() {
  if [ "$FA_SKIP_PATH_UPDATE" = "1" ]; then
    return 0
  fi
  case ":${PATH:-}:" in
    *":$FA_BIN_DIR:"*)
      return 0
      ;;
  esac

  export_line="export PATH=\"$FA_BIN_DIR:\$PATH\""
  for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
    if [ -f "$rc" ]; then
      if ! grep -Fq "$FA_BIN_DIR" "$rc" 2>/dev/null; then
        printf '\n# Added by fa installer\n%s\n' "$export_line" >> "$rc"
      fi
    fi
  done
  log "Added $FA_BIN_DIR to your shell profile. Restart your shell or run: $export_line"
}

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

NODE_BIN=$(ensure_node)

if [ "$FROM_SOURCE" -eq 1 ]; then
  install_from_source "$NODE_BIN"
else
  RESOLVED_VERSION=""
  if [ -n "$FA_RELEASE_BASE_URL" ] && [ -n "$FA_VERSION" ]; then
    RESOLVED_VERSION="${FA_VERSION#v}"
  else
    RESOLVED_VERSION=$(resolve_latest_version || true)
  fi

  if [ -n "$RESOLVED_VERSION" ]; then
    install_from_release "$RESOLVED_VERSION"
  else
    log "No GitHub release found for ${FA_REPO}; falling back to building from main..."
    install_from_source "$NODE_BIN"
  fi
fi

mkdir -p "$FA_BIN_DIR"
SHIM_PATH="$FA_BIN_DIR/fa"
cat > "$SHIM_PATH" <<EOF
#!/bin/sh
set -eu
FA_NODE="\${FA_NODE:-$NODE_BIN}"
exec "\$FA_NODE" "$FA_INSTALL_DIR/app/dist/cli.js" "\$@"
EOF
chmod 755 "$SHIM_PATH"

update_shell_path
log "Installed fa to $SHIM_PATH"
"$SHIM_PATH" --version || true
