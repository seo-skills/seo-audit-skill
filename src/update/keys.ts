/**
 * Public keys that may sign the release channel's manifests.
 *
 * A manifest from downloads.seomator.com is trusted only if one of these keys
 * signed it. The matching private key never touches the repo or R2: it lives
 * in the owner's password manager, and `scripts/release-assets.mjs` reads it
 * from the file named by `SEOMATOR_RELEASE_KEY`.
 *
 * To rotate, ship the new key here one release before signing with it. To
 * revoke a leaked key, remove it here in an emergency npm release (the
 * rollback runbook in docs/RELEASING.md).
 *
 * `spki` is the raw SubjectPublicKeyInfo DER, base64. `id` is the first 16 hex
 * characters of its sha256, the `keyId` an envelope names.
 */
export interface PinnedKey {
  id: string;
  spki: string;
}

export const PINNED_KEYS: readonly PinnedKey[] = [
  // Generated 2026-11-19
  { id: 'c24ba187f679ef0a', spki: 'MCowBQYDK2VwAyEARspL2YVWKTNpN743QtL63RqZ5sxeqUhpf+H1/HrpLw8=' },
];
