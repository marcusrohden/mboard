# 17. Releases are signed with one self-signed certificate, and cookies aren't encrypted

- Status: accepted (asked for by the user, 2026-11-30)
- Qualifies: ADR 0004, ADR 0011

## Context

After every app update, the user had to type their login password and allow mboard again before it would open.

- **Ad-hoc identity:** macOS remembers what a person allowed an app to do by the app's designated requirement. An ad-hoc signature has no signer, so its requirement is the hash of that one build: `codesign -dr- /Applications/mboard.app` showed `designated => cdhash H"dec0c242…"`. Every release has a new hash, so to macOS every version is a new app. ADR 0011 avoided Apple Events for this reason.
- **The password prompt** was the keychain. The `EnableCookieEncryption` fuse made Electron keep a key as `mboard Safe Storage` in the login keychain and read it at every launch. The keychain trusts only the build that was allowed, so each version asked for the login password again. mboard's cookie store was empty, and nothing in mboard uses `safeStorage`.
- **The allow prompt** was folder access. The board folder is in Obsidian's iCloud folder, and that grant is tied to the same requirement.

Three ways to give every version one identity were weighed:

- **Developer ID and notarisation** (paid Apple Developer Program, $99 a year). It also removes the Open Anyway steps of a first install, and allows Squirrel (ADR 0004). The user chose not to pay for it.
- **An Apple Development certificate from a free Apple account.** It is meant for running builds on the developer's own devices. It names the person in every public release, and it expires within a year, so the secret would need renewing.
- **A self-signed code-signing certificate.** It's free, names no one, and can be valid for 20 years. macOS doesn't trust it, but trust isn't needed: `codesign --verify --deep --strict` accepts the signature on a Mac that has never seen the certificate, and the requirement names the certificate itself.

## Decision

- **Releases are signed with one self-signed certificate,** "mboard release signing": RSA 3072, code signing only, valid for 7300 days. The designated requirement becomes `identifier "com.electron.mboard" and certificate leaf = H"<its SHA-1>"`, the same for every version. A rehearsal confirmed that one build satisfies another build's requirement, after the zip and unzip a release goes through.
- **Creating it** is a one-off step for the user: `scripts/release/create-signing-certificate.sh` makes it, keeps it in their login keychain, and stores it and its password as the Actions secrets `MBOARD_SIGNING_CERTIFICATE` and `MBOARD_SIGNING_CERTIFICATE_PASSWORD`. It refuses to replace an existing certificate or secrets, because a new certificate is a new identity.
- **Releasing:** `release.yml` loads the certificate into a keychain of its own (`scripts/release/load-signing-certificate.sh`), builds with `MBOARD_SIGNING_IDENTITY` and `MBOARD_SIGNING_KEYCHAIN` set, and checks the built app's requirement names that certificate. Without the secrets the release fails, so a version is never signed ad hoc by mistake. The keychain is deleted at the end of the run.
- **Other builds stay ad hoc.** The `postPackage` hook signs with `MBOARD_SIGNING_IDENTITY` when it is set, and ad hoc otherwise, then verifies as before. Signatures carry no timestamp, so a build never needs a timestamp server.
- **Cookies aren't encrypted:** the `EnableCookieEncryption` fuse is off. mboard has no logins, the renderer makes no requests, and main's only requests are anonymous GitHub API calls (ADR 0004). So mboard never reads the keychain, and the password prompt is gone for good, whatever the signature.

## Consequences

- **One more round of prompts.** The first signed version is a new identity to macOS, so the folder access prompt shows once more after updating to it. After that, versions keep what was allowed.
- **No more keychain prompt**, from the first version with the fuse off. The `mboard Safe Storage` item stays in the login keychain unused, and can be deleted. A cookie written before the change would be unreadable, but the store was empty.
- **The certificate must not be lost.** GitHub secrets can't be read back, so the login keychain holds the only copy unless it is exported. A replaced certificate means one more round of prompts on every Mac.
- **First install is unchanged.** `spctl --assess` rejects a self-signed build just as it rejects an ad-hoc one, and the signature still verifies, so a quarantined download doesn't read as damaged. A first install still needs Open Anyway or `xattr -dr com.apple.quarantine`.
- **A local build is a different app** from a release: it is ad hoc, unless it is built with `MBOARD_SIGNING_IDENTITY` set to the release certificate in the login keychain.
- **Sandbox:** inside the Claude Code sandbox, `codesign --verify` can't reach the trust service and reports a self-signed build as `CSSMERR_TP_NOT_TRUSTED`. Ad-hoc builds still package there. Signed builds need the sandbox disabled.
- **An identity check for app updates is now possible.** The installer could refuse a new version that doesn't satisfy the running version's requirement. That would prove a release was signed with the certificate, not only that the zip is the one GitHub holds (ADR 0004). It isn't part of this decision.
