# Releasing SEOmator

How a version reaches users without depending on GitHub: npm for the CLI,
and downloads.seomator.com (Cloudflare R2) for the agent skill, the source
archive, the downloads page and the signed pointer the CLI checks once a day.

## One-time setup

1. **R2.**
   - Create the bucket `seomator-downloads`. Attach the custom domain
     `downloads.seomator.com` (the seomator.com zone is on Cloudflare).
   - Add a URL Rewrite rule mapping `/` to `/index.html`. R2 serves no index
     for a folder; until the rule exists, link to `/index.html`.
   - Create an R2 API token scoped to that bucket.
   - Optional: a Cloudflare API token with "Cache Purge" on the zone, so
     `promote` can purge `latest.json` and the downloads page.
2. **Signing key.** Generate the Ed25519 pair once. macOS's `/usr/bin/openssl`
   is LibreSSL without Ed25519; use Homebrew's:

   ```bash
   /opt/homebrew/bin/openssl genpkey -algorithm ed25519 -out ~/.config/seomator-release-key.pem
   chmod 600 ~/.config/seomator-release-key.pem
   ```

   Store a copy in the password manager. The private key never goes into the
   repo or R2. Pin the public key in `src/update/keys.ts` (the id is the first
   16 hex characters of the SPKI DER's sha256):

   ```bash
   /opt/homebrew/bin/openssl pkey -in ~/.config/seomator-release-key.pem -pubout -outform DER > /tmp/spki.der
   echo "id: $(shasum -a 256 /tmp/spki.der | cut -c1-16)  spki: $(base64 < /tmp/spki.der)"
   ```

   A key must be pinned in a published CLI before anything signed with it
   reaches users. To rotate, ship the new key one release before signing with it.
3. **Secrets file.** `~/.config/seomator-release.env`, `chmod 600`:

   ```bash
   SEOMATOR_RELEASE_KEY=/Users/you/.config/seomator-release-key.pem
   R2_ACCOUNT_ID=…
   R2_ACCESS_KEY_ID=…
   R2_SECRET_ACCESS_KEY=…
   # optional
   CLOUDFLARE_ZONE_ID=…
   CLOUDFLARE_API_TOKEN=…
   ```

   The script reads it itself (or `--secrets <path>`), passes the R2 keys only
   to `aws`, and never prints a value.
4. `aws` on PATH (`brew install awscli`).

`npm run release:assets -- preflight` checks all of this and names what is missing.

## Choosing the version

After 9.0.0, releases stay on 9.x:

- **Minor** (9.1.0, 9.2.0): new features, new rules, changed scores.
- **Patch** (9.1.1): fixes only.
- **Major** (10.0.0): only when the maintainers decide it together, never by
  default. Keep the old behaviour working where a change would break a script.

## Each release

1. Version, CHANGELOG, docs: `npm version X --no-git-tag-version`, a
   `## [X] - date` section, `npm run sync:docs`.
2. Commit, tag `vX`, `npm publish` (the CLAUDE.md checklist).
3. `npm run release:assets -- prepare` builds `releases/X/` from the tag:
   skill files, CHANGELOG section, source archive, the published npm tarball,
   the signed `release.json`, then `.complete`. It reads the public URLs back
   and verifies them before saying it is done. A stopped run resumes.
4. `npm run release:assets -- promote X` signs `latest.json` with the next
   serial, re-points the source alias, regenerates the downloads page and
   purges the cache.
5. Check: `seomator self update --check` reports X within 10 minutes. If not,
   step 3 or 4 did not run.

To publish a release without its source archive, pass `--no-source` to `prepare`.

Rehearse on staging first: `--staging` writes under `staging/`, and
`SEOMATOR_UPDATE_BASE=https://downloads.seomator.com/staging` points a CLI at it.

## Publish the Mac app

Build it notarized (`docs/ELECTRON-APP.md`), then:

```bash
npm run release:assets -- desktop --dmg release/SEOmator-<v>-mac.dmg
```

It mounts the disk image and refuses an app that Gatekeeper does not accept as
notarized, or whose version is not `<v>`. Then it uploads:

- `desktop/SEOmator-<v>-mac.dmg`, which never changes;
- a copy at `desktop/SEOmator-mac.dmg`, the address that always serves the
  newest (cached 5 minutes, saved under the versioned name);
- `desktop/mac.json` describing it.

The downloads page gains a "Desktop app for Mac" section linking the newest,
and every later `promote` keeps it. The app does not update itself yet: users
download it again.

## Backfilling 8.0.1 (Phase 0)

8.0.1 shipped before the channel existed. Publish its folder without
announcing anything:

```bash
npm run release:assets -- prepare --version 8.0.1 --no-source
npm run release:assets -- promote 8.0.1   # only if no newer release is promoted
```

Without a signing key yet, `npm run release:assets -- index --version 8.0.1
--out /tmp/phase0` writes the downloads page and the tag's exact skill bytes
to a folder, ready to upload by hand with `Cache-Control: public,
max-age=31536000, immutable` on the skill files.

## Rollback runbook

- **Bad CLI release.** `release-assets promote <previous>` signs a pointer
  with the next serial pointing back. Then
  `npm dist-tag add @seomator/seo-audit@<previous> latest`. Fix forward; users
  on the bad version are told about the next good one by the same notice.
- **Bad skill.** Release folders are immutable and cached for a year, and a
  CLI fetches exactly its own version's folder. Ship `x.y.z+1`.
- **Withdrawal** (a release that must come down): delete `releases/<v>/` from R2, purge it
  from the cache, `release-assets promote <newest allowed> --withdraw <v>`,
  `npm deprecate @seomator/seo-audit@<v> "<reason>"`. Every later pointer
  carries the withdrawn list, and users on `<v>` are told to move off it.
  This is the only case that deletes a release folder.
- **Leaked signing key.**
  1. Generate a new key and ship an emergency CLI through npm that pins only
     the new key.
  2. Re-sign the manifests with the new key and purge them from the cache.
  3. CLIs that pin only the old key can no longer verify anything: they go
     quiet (no notice; `skill install` fails verification). npm and the README
     are the only way to reach them.
