set -eu
umask 077
cd "$(dirname "$0")"
mkdir -p .env.pilot
cd .env.pilot
for file in db jwt overlay; do
  if ! test -s "$file"; then openssl rand -hex 32 > "$file"; fi
done
host=live.streamerspace.com.br
trap 'unlink ca.key 2>/dev/null || true' EXIT
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -x509 -days 7 -keyout ca.key -out ca.pem -subj "/CN=Streamer Space piloto local" -addext "basicConstraints=critical,CA:true,pathlen:0" -addext "keyUsage=critical,keyCertSign" -addext "nameConstraints=critical,permitted;DNS:$host"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout live.key -out live.csr -subj "/CN=$host"
openssl x509 -req -in live.csr -CA ca.pem -CAkey ca.key -days 7 -out live.pem -extfile /dev/stdin <<END
subjectAltName=DNS:$host
basicConstraints=critical,CA:false
extendedKeyUsage=serverAuth
keyUsage=critical,digitalSignature
END
openssl verify -verify_hostname "$host" -CAfile ca.pem live.pem
printf 'PILOT_USER=%s:%s\n' "$(id -u)" "$(id -g)" > ../.env
