# Prepare a release

[Desktop builds](../.github/workflows/desktop.yml) tests pull requests on macOS and Windows. Pushes to `main` also produce installers under **Actions → Desktop builds → Artifacts**. These test downloads expire after seven days.

## First release

1. Open [Desktop builds](https://github.com/sitefinitysteve/project-hub/actions/workflows/desktop.yml). Confirm the latest run on `main` passed.
2. Choose **Run workflow**, select **main**, and check **Create a draft GitHub Release from main after all builds pass**. Click **Run workflow**.
3. When both builds finish, open [Releases](https://github.com/sitefinitysteve/project-hub/releases). Edit the **Project Hub 1.0.0** draft and add release notes.
4. Verify all four assets below. Test the installers on their target machines. Confirm the app starts, an interactive command accepts input, and a Git diff opens.
5. Click **Publish release** when ready. Publishing makes the downloads available on the Releases page.

| Asset suffix | Target |
| --- | --- |
| `macOS-arm64.dmg` | Apple Silicon |
| `Windows-x64-setup.exe` | Intel and AMD PCs |
| `Windows-arm64-setup.exe` | Windows on ARM, including Parallels |
| `SHA256SUMS.txt` | Checksums of the three installers |

The workflow uses the built-in GitHub token. Only the draft job gets write access. Leaving the checkbox clear runs the builds without creating a release.

## Signing

The default Mac build uses an ad hoc signature and has no Apple notarization. Windows installers are unsigned. Include that information in release notes. These builds can trigger operating system warnings or be blocked.

Before distributing signed builds, follow Tauri’s [macOS signing and notarization](https://v2.tauri.app/distribute/sign/macos/) and [Windows code signing](https://v2.tauri.app/distribute/sign/windows/) guides. Keep credentials out of the repository. The workflow currently has no signing credentials configured.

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
