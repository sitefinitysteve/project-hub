# Prepare a release

[Desktop builds](../.github/workflows/desktop.yml) tests pull requests on macOS and Windows. Pushes to `main` also produce installers under **Actions → Desktop builds → Artifacts**. These test downloads expire after seven days.

## First release

1. Open [Desktop builds](https://github.com/sitefinitysteve/project-hub/actions/workflows/desktop.yml). Confirm the latest run on `main` passed.
2. Choose **Run workflow**, select **main**, and check **Create a draft GitHub Release from main after all builds pass**. Click **Run workflow**.
3. When both builds finish, open [Releases](https://github.com/sitefinitysteve/project-hub/releases). Edit the **Project Hub 1.0.0** draft and add release notes.
4. Verify all six assets below. Test the installers on their target machines. Confirm the app starts, an interactive command accepts input, and a Git diff opens.
5. When ready, publish the draft as the **latest** stable release. This makes the downloads public and offers the update to older installations with the updater. Drafts and prereleases stay out of the update feed.

Publishing a draft can create its version tag and trigger another **Desktop builds** run. When the tag already has a published release, **Check for a published release** passes and the build and draft jobs are skipped.

| Asset suffix | Target |
| --- | --- |
| `macOS-arm64.dmg` | Apple Silicon |
| `Windows-x64-setup.exe` | Intel and AMD PCs |
| `Windows-arm64-setup.exe` | Windows on ARM, including Parallels |
| `macOS-arm64.app.tar.gz` | In-app update for Apple Silicon |
| `latest.json` | Versions, download URLs and signatures for the updater |
| `SHA256SUMS.txt` | Checksums of the other five assets |

The workflow uses the built-in GitHub token. Only the draft job gets write access. Leaving the checkbox clear runs the builds without creating a release.

## In-app updates

The app checks [latest.json](https://github.com/sitefinitysteve/project-hub/releases/latest/download/latest.json) at startup and every six hours. The endpoint becomes available when the first release is published. Keep the repository public and preserve the asset names. The manifest points to a specific tag so a new release cannot change a download already in progress.

After publishing a newer version, open an older installed build. Click the circled up arrow at the bottom right of the sidebar. Confirm the app restarts, the project list is intact and the arrow disappears. In the **Project Hub** menu on macOS or **Settings** on Windows, open **About Project Hub** to verify the version. **Check for Updates** should now report that the app is up to date. Development sessions started with `npm run dev` skip updates.

## Signing

Only the draft job needs the [Tauri updater signing key](https://v2.tauri.app/plugin/updater/#signing-updates). The [signing script](../Scripts/sign-updates.sh) signs the packaged Mac app archive and both Windows installers with the release version. It verifies each signature against the public key in [tauri.conf.json](../src-tauri/tauri.conf.json) before embedding it in `latest.json`. Normal builds need no secret.

Keep a secure backup of the private key outside the repository. Existing installations trust its matching public key. If the GitHub Actions secret needs to be restored, use the original key from the release machine.

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo sitefinitysteve/project-hub < ~/.tauri/project-hub.key
```

Operating system signing is separate. The Mac build uses an ad hoc signature without Apple notarization. Windows installers have no Authenticode signature. Keep the warning in the release notes because either OS may block installation. See Tauri’s [macOS signing and notarization](https://v2.tauri.app/distribute/sign/macos/) and [Windows code signing](https://v2.tauri.app/distribute/sign/windows/) guides.

## Next version

After installing dependencies and running the tests, use the npm version hook to update the app version and both lockfiles together.

```sh
npm version patch --no-git-tag-version
npm run check
npm test
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
git commit -m "Prepare the next patch release"
git push origin main
```

Repeat the draft steps on the new commit. Alternatively, push a matching tag such as `v1.0.1` to trigger a draft for that exact commit. Use one method per version. The workflow rejects mismatched tags and refuses to overwrite an existing release.
