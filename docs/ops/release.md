# Runbook: making a release

A `v*` tag starts `.github/workflows/release.yml`. It runs the CI gate, builds the image for amd64 and arm64, pushes it to GHCR, and **drafts** a GitHub release with `compose.yaml`, `qotion.mcpb` and `SHA256SUMS`.

1. Set the new version in the four `package.json` files (root, `apps/server`, `apps/web`, `packages/core`) and in both places in `deploy/compose.yaml` as well as the README and install guide.
2. Add a `## <version>` section to `CHANGELOG.md`. It becomes the release notes. Say so there when an upgrade needs a manual step.
3. If the desktop extension changed, raise the version in `apps/desktop-extension/package.json` too.
4. Run `node scripts/check-release.ts v<version>`, open a PR, wait for a green CI gate, merge to main, then tag that commit: `git tag v<version> && git push origin v<version>`.
5. Try the image while signed in to GHCR (`docker login ghcr.io`), following the install guide with the draft's `compose.yaml`.
6. **First release only:** a new GHCR package is private. Make it public in the package settings, then check a pull after `docker logout ghcr.io`. This cannot be undone.
7. Publish the draft, then move `latest`: `docker buildx imagetools create -t ghcr.io/fastestdevalive/qotion:latest ghcr.io/fastestdevalive/qotion:<version>`.

The browser suite is not part of the release gate yet, because it has known failures. Run it by hand from Actions → CI → Run workflow.
