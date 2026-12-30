set -eu
cd "$(dirname "$0")"
export OVERLAY_LAB="$(cd .. && pwd)"
export STREAMER_SPACE_ACCOUNT_DEV_ORIGIN=http://127.0.0.1:14321
export STREAMER_SPACE_CHAT_WORKER=staging
export SSL_CERT_FILE="$PWD/.env.pilot/ca.pem"
export SSL_CERT_DIR=/etc/ssl/certs
desktop="${DESKTOP:-$HOME/Documentos/Projetos/Rust/Stream Space App}"
curl --noproxy '*' -fsS "$STREAMER_SPACE_ACCOUNT_DEV_ORIGIN/conta/desktop/" | grep -q 'Vincular desktop de teste' || { echo 'Conta do piloto indisponível.' >&2; exit 1; }
curl --noproxy '*' --resolve live.streamerspace.com.br:443:127.0.0.1 --cacert "$SSL_CERT_FILE" -fsS https://live.streamerspace.com.br/o/00000000-0000-4000-8000-000000000000 | grep -q 'Chat WebRTC' || { echo 'Receptor do piloto indisponível.' >&2; exit 1; }
cd "$desktop"
exec ./target/debug/streamer-space-desktop
