#!/usr/bin/env bash
#
# Creates mboard's release signing certificate. Run it once, before the first signed release (ADR 0017).
#
# It makes a self-signed code-signing certificate and keeps it in your login keychain, the only copy that
# can be read back. It then stores the certificate and its password as the repository's Actions secrets,
# which release.yml signs every release with. Nothing secret is printed.
#
# It refuses to run when the certificate or the secrets already exist. Replacing the certificate gives
# mboard a new identity, so every Mac asks for its permissions once more.
#
# Usage: scripts/release/create-signing-certificate.sh
# Environment: MBOARD_KEYCHAIN, the keychain to keep the certificate in (default: your login keychain).

set -euo pipefail

readonly COMMON_NAME="mboard release signing"
readonly VALID_DAYS=7300
readonly CERTIFICATE_SECRET="MBOARD_SIGNING_CERTIFICATE"
readonly PASSWORD_SECRET="MBOARD_SIGNING_CERTIFICATE_PASSWORD"
readonly OPENSSL="/usr/bin/openssl"
readonly KEYCHAIN="${MBOARD_KEYCHAIN:-${HOME}/Library/Keychains/login.keychain-db}"

work_folder=""

remove_work_folder() {
  if [[ -n "${work_folder}" ]]; then rm -rf "${work_folder}"; fi
}

fail() {
  echo "$*" >&2
  exit 1
}

check_prerequisites() {
  [[ "$(uname -s)" == "Darwin" ]] || fail "Run this on a Mac: the certificate is kept in a keychain."
  command -v gh >/dev/null || fail "Install the GitHub CLI (gh), then run this again."
  gh auth status >/dev/null 2>&1 || fail "Sign in to GitHub first with: gh auth login"
  [[ -f "${KEYCHAIN}" ]] || fail "There's no keychain at ${KEYCHAIN}."
}

refuse_to_replace() {
  local repository="$1"
  if security find-certificate -c "${COMMON_NAME}" "${KEYCHAIN}" >/dev/null 2>&1; then
    fail "\"${COMMON_NAME}\" is already in ${KEYCHAIN}, so nothing was changed.
To replace it, delete it in Keychain Access first. Every Mac will then ask for mboard's permissions once more."
  fi
  local secret_names
  secret_names="$(gh secret list --repo "${repository}" --json name --jq '.[].name')"
  if grep -qxE "${CERTIFICATE_SECRET}|${PASSWORD_SECRET}" <<<"${secret_names}"; then
    fail "${repository} already has the signing secrets, so nothing was changed.
To replace them, delete them first: gh secret delete ${CERTIFICATE_SECRET} --repo ${repository}
and gh secret delete ${PASSWORD_SECRET} --repo ${repository}"
  fi
}

write_certificate_config() {
  cat >"$1" <<EOF
[req]
distinguished_name = subject
x509_extensions = code_signing
prompt = no
[subject]
CN = ${COMMON_NAME}
[code_signing]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF
}

create_identity() {
  local work="$1"
  write_certificate_config "${work}/certificate.cnf"
  "${OPENSSL}" req -x509 -newkey rsa:3072 -nodes -days "${VALID_DAYS}" -config "${work}/certificate.cnf" \
    -keyout "${work}/key.pem" -out "${work}/certificate.pem" 2>/dev/null
  "${OPENSSL}" rand -hex 32 | tr -d '\n' >"${work}/password"
  "${OPENSSL}" pkcs12 -export -name "${COMMON_NAME}" -inkey "${work}/key.pem" -in "${work}/certificate.pem" \
    -passout "file:${work}/password" -out "${work}/identity.p12"
}

fingerprint_of() {
  "${OPENSSL}" x509 -in "$1" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d ':'
}

main() {
  check_prerequisites
  local repository
  repository="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
  refuse_to_replace "${repository}"

  umask 077
  trap remove_work_folder EXIT
  work_folder="$(mktemp -d)"

  create_identity "${work_folder}"
  security import "${work_folder}/identity.p12" -k "${KEYCHAIN}" -f pkcs12 -P "$(cat "${work_folder}/password")" \
    -T /usr/bin/codesign >/dev/null
  echo "Kept \"${COMMON_NAME}\" in ${KEYCHAIN}."

  base64 -i "${work_folder}/identity.p12" | tr -d '\n' | gh secret set "${CERTIFICATE_SECRET}" --repo "${repository}"
  gh secret set "${PASSWORD_SECRET}" --repo "${repository}" <"${work_folder}/password"

  echo
  echo "Releases from ${repository} will now be signed with \"${COMMON_NAME}\","
  echo "SHA-1 $(fingerprint_of "${work_folder}/certificate.pem"), valid for ${VALID_DAYS} days."
  echo "Your login keychain holds the only copy that can be read back: GitHub secrets can't be."
  echo "For a copy off this Mac, export it from Keychain Access (File › Export Items…, as .p12)."
}

main "$@"
