#!/usr/bin/env bash
#
# Loads the release signing certificate from the Actions secrets into a keychain of its own, for release.yml
# (ADR 0017). It points the build at it by adding MBOARD_SIGNING_IDENTITY and MBOARD_SIGNING_KEYCHAIN to
# GITHUB_ENV. It fails when the secrets aren't set, so a release is never signed ad hoc by mistake.
#
# Environment: SIGNING_CERTIFICATE (the .p12, base64), SIGNING_CERTIFICATE_PASSWORD, RUNNER_TEMP and
# GITHUB_ENV.

set -euo pipefail

readonly KEYCHAIN="${RUNNER_TEMP}/mboard-signing.keychain-db"
readonly IDENTITY_FILE="${RUNNER_TEMP}/mboard-signing.p12"
readonly KEYCHAIN_LOCK_SECONDS=3600

if [[ -z "${SIGNING_CERTIFICATE:-}" || -z "${SIGNING_CERTIFICATE_PASSWORD:-}" ]]; then
  echo "::error::The MBOARD_SIGNING_CERTIFICATE and MBOARD_SIGNING_CERTIFICATE_PASSWORD secrets aren't set. Create them once with scripts/release/create-signing-certificate.sh (docs/development.md)."
  exit 1
fi

keychain_password="$(/usr/bin/openssl rand -hex 32)"
security create-keychain -p "${keychain_password}" "${KEYCHAIN}"
security set-keychain-settings -lut "${KEYCHAIN_LOCK_SECONDS}" "${KEYCHAIN}"
security unlock-keychain -p "${keychain_password}" "${KEYCHAIN}"

umask 077
trap 'rm -f "${IDENTITY_FILE}"' EXIT
printf '%s' "${SIGNING_CERTIFICATE}" | base64 --decode >"${IDENTITY_FILE}"
security import "${IDENTITY_FILE}" -k "${KEYCHAIN}" -f pkcs12 -P "${SIGNING_CERTIFICATE_PASSWORD}" \
  -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "${keychain_password}" "${KEYCHAIN}" >/dev/null
security list-keychains -d user | xargs security list-keychains -d user -s "${KEYCHAIN}"

identity="$(security find-identity -p codesigning "${KEYCHAIN}" | awk '/^ *1\) / { print $2; exit }')"
if [[ -z "${identity}" ]]; then
  echo "::error::The MBOARD_SIGNING_CERTIFICATE secret holds no code-signing identity."
  exit 1
fi

echo "MBOARD_SIGNING_IDENTITY=${identity}" >>"${GITHUB_ENV}"
echo "MBOARD_SIGNING_KEYCHAIN=${KEYCHAIN}" >>"${GITHUB_ENV}"
echo "Loaded the release signing certificate, SHA-1 ${identity}."
