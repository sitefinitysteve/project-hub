use super::*;
use crate::builds::project_outputs;
fn mixed(selected: &str) {
    let work = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(work.path()).unwrap();
    let root = base.join("project");
    let other = base.join("other-project");
    let shared = base.join("shared");
    fs::create_dir_all(&shared).unwrap();
    fs::write(shared.join("preserve"), b"shared content").unwrap();
    let files = [
        ("src/app.txt", "source"),
        ("composer.json", "{}"),
        ("composer.lock", "locked"),
        ("vendor/autoload.php", "<?php"),
        (
            "vendor/composer/installed.json",
            r#"{"packages":[{"name":"demo/pkg"}]}"#,
        ),
        ("vendor/demo/pkg/thing.php", "composer content"),
        ("package.json", "{}"),
        ("package-lock.json", "{}"),
        ("node_modules/demo/package.json", "{}"),
        ("node_modules/demo/thing.js", "node content"),
    ];
    for dir in [&root, &other, &root.join("apps/web")] {
        for (rel, content) in files {
            let path = dir.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }
    }
    let target = root.join(selected);
    let package = target.join(if selected == "vendor" {
        "demo/pkg"
    } else {
        "demo"
    });
    fs::hard_link(shared.join("preserve"), package.join("shared-file")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&shared, package.join("shared-directory")).unwrap();
    let projects = project_outputs(
        [
            ("app".into(), root.clone()),
            ("other".into(), other.clone()),
        ]
        .into_iter(),
    );
    let scan = size::project_size(&root, &projects, || false);
    assert_eq!(
        scan.folders.iter().filter(|f| f.blocked.is_none()).count(),
        4
    );
    assert!(scan.folders.iter().all(|f| !f.missing_lockfile));
    #[cfg(unix)]
    assert!(scan
        .folders
        .iter()
        .all(|f| f.has_links == (f.path == target)));
    for wrong in [
        &root,
        &other.join(selected),
        &root.join("src"),
        &shared,
        &package,
    ] {
        assert!(clean_current(&root, wrong, &projects).is_err());
        assert!(target.is_dir());
    }
    clean_current(&root, &target, &projects).unwrap();
    assert!(!target.try_exists().unwrap());
    for dir in [&root, &other, &root.join("apps/web")] {
        for (rel, content) in files {
            let path = dir.join(rel);
            if !path.starts_with(&target) {
                assert_eq!(
                    fs::read_to_string(&path).unwrap(),
                    content,
                    "{}",
                    path.display()
                );
            }
        }
    }
    assert_eq!(
        fs::read(shared.join("preserve")).unwrap(),
        b"shared content"
    );
}
#[test]
fn just_vendor() {
    mixed("vendor")
}
#[test]
fn just_node_modules() {
    mixed("node_modules")
}

fn composer() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let work = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(work.path()).unwrap();
    let vendor = root.join("vendor");
    fs::create_dir_all(vendor.join("composer")).unwrap();
    fs::create_dir_all(vendor.join("demo/pkg")).unwrap();
    fs::write(root.join("composer.json"), "{}").unwrap();
    fs::write(vendor.join("autoload.php"), "<?php").unwrap();
    fs::write(
        vendor.join("composer/installed.json"),
        r#"[{"name":"demo/pkg"}]"#,
    )
    .unwrap();
    fs::write(vendor.join("demo/pkg/script"), "tool").unwrap();
    (work, root, vendor)
}

#[test]
fn protects_global_package_directories_and_home_projects() {
    let temp = tempfile::tempdir().unwrap();
    let home = dunce::canonicalize(temp.path()).unwrap();
    for name in [
        ".config/composer/vendor",
        ".local/share/pnpm/global/node_modules",
        "Library/pnpm/global/node_modules",
    ] {
        assert!(protection::overlaps_storage(
            &home.join(name),
            default_homes(&home)
        ));
    }
    assert!(!protection::overlaps_storage(
        &home.join("local/vendor"),
        default_homes(&home)
    ));
    let actual = dirs::home_dir().unwrap();
    assert!(protected(&actual, &actual.join("work/app/node_modules")));
    assert!(protected(&home, &home.join(".npm-global/lib/node_modules")));
    let config = dirs::config_dir().unwrap().join("Composer");
    assert!(protected(&config, &config.join("vendor")));
}

#[test]
fn rejects_stale_confirmation_even_when_the_replacement_is_the_same_size() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let before = size::project_size(&root, &projects, || false)
        .folders
        .remove(0);
    let old = root.join("previous");
    fs::rename(&vendor, &old).unwrap();
    fs::create_dir(&vendor).unwrap();
    for name in ["composer", "autoload.php", "demo"] {
        fs::rename(old.join(name), vendor.join(name)).unwrap();
    }
    let after = size::project_size(&root, &projects, || false)
        .folders
        .remove(0);
    assert_eq!(before.bytes, after.bytes);
    assert_eq!(
        clean(
            &root,
            &vendor,
            &projects,
            &before.revision.to_string(),
            before.bytes
        )
        .unwrap_err(),
        removal::CHANGED
    );
    assert!(vendor.join("demo/pkg/script").is_file());
    assert!(clean(
        &root,
        &vendor,
        &projects,
        &after.revision.to_string(),
        after.bytes + 1
    )
    .is_err());
    assert!(vendor.join("autoload.php").is_file());
}

#[test]
fn refuses_changed_contents_and_new_files_after_verification() {
    let (_temp, root, vendor) = composer();
    let mut entries = Vec::new();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let scan = size::for_cleanup(&root, &projects, &vendor, &mut entries);
    let before = &scan.folders[0];
    assert!(before.blocked.is_none());
    let added = vendor.join("demo/pkg/new.txt");
    fs::write(&added, "keep").unwrap();
    assert!(clean(
        &root,
        &vendor,
        &projects,
        &before.revision.to_string(),
        before.bytes
    )
    .is_err());
    assert!(vendor.join("autoload.php").is_file());
    assert!(removal::remove(&vendor, &entries).is_err());
    assert_eq!(fs::read_to_string(added).unwrap(), "keep");
}

#[test]
fn refuses_unverified_vendor_and_overlapping_projects() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    for name in [
        "notes.txt",
        "demo/pkg/.git",
        "demo/pkg/.pnpm-store",
        "unknown/file",
    ] {
        let path = vendor.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "keep").unwrap();
        assert!(clean_current(&root, &vendor, &projects).is_err(), "{name}");
        assert!(path.is_file());
        fs::remove_file(path).unwrap();
    }
    for other in [root.clone(), vendor.join("demo/pkg")] {
        let shared =
            project_outputs([("app".into(), root.clone()), ("other".into(), other)].into_iter());
        assert!(clean_current(&root, &vendor, &shared).is_err());
    }
    fs::write(vendor.join("composer/installed.json"), "invalid").unwrap();
    assert!(clean_current(&root, &vendor, &projects).is_err());
    assert!(vendor.join("demo/pkg/script").is_file());
}

#[test]
fn refuses_tracked_vendor_files() {
    let (_temp, root, vendor) = composer();
    for args in [
        &["init", "-q"][..],
        &[
            "--literal-pathspecs",
            "add",
            "-f",
            "--",
            "vendor/demo/pkg/script",
        ],
    ] {
        assert!(std::process::Command::new("git")
            .current_dir(&root)
            .args(args)
            .status()
            .unwrap()
            .success());
    }
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    assert!(clean_current(&root, &vendor, &projects)
        .unwrap_err()
        .contains("Git-tracked"));
    assert!(vendor.join("demo/pkg/script").is_file());
}

#[cfg(unix)]
#[test]
fn allows_only_verified_local_composer_bin_links() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    fs::create_dir(vendor.join("bin")).unwrap();
    let link = vendor.join("bin/tool");
    std::os::unix::fs::symlink("../../composer.json", &link).unwrap();
    assert!(clean_current(&root, &vendor, &projects).is_err());
    fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink("../demo/pkg/script", &link).unwrap();
    clean_current(&root, &vendor, &projects).unwrap();
    assert!(root.join("composer.json").is_file());
    assert!(!vendor.exists());
}

#[cfg(windows)]
#[test]
fn locked_file_stops_cleanup_before_any_deletion() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let _locked = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(vendor.join("demo/pkg/script"))
        .unwrap();
    assert!(clean_current(&root, &vendor, &projects).is_err());
    assert!(vendor.join("autoload.php").is_file());
    assert!(vendor.join("composer/installed.json").is_file());
    assert!(vendor.join("demo/pkg/script").is_file());
}

#[test]
fn replacement_after_rescan_is_left_intact() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let mut entries = Vec::new();
    let scan = size::for_cleanup(&root, &projects, &vendor, &mut entries);
    assert!(scan.folders[0].blocked.is_none());
    let backup = root.join("original");
    fs::rename(&vendor, &backup).unwrap();
    fs::create_dir(&vendor).unwrap();
    fs::write(vendor.join("autoload.php"), "<?php").unwrap();
    assert!(removal::remove(&vendor, &entries).is_err());
    assert!(vendor.join("autoload.php").is_file());
    assert!(backup.join("autoload.php").is_file());
}

#[cfg(windows)]
#[test]
fn refuses_windows_junctions_and_still_scans_siblings() {
    let (_temp, root, vendor) = composer();
    let shared = root.join("shared");
    fs::create_dir(&shared).unwrap();
    fs::write(shared.join("keep"), "safe").unwrap();
    fs::create_dir(root.join("node_modules")).unwrap();
    assert!(std::process::Command::new("cmd.exe")
        .current_dir(&root)
        .args([
            "/d",
            "/c",
            "mklink",
            "/J",
            r"vendor\demo\pkg\link",
            "shared"
        ])
        .status()
        .unwrap()
        .success());
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let scan = size::project_size(&root, &projects, || false);
    assert!(scan
        .folders
        .iter()
        .any(|f| f.path == vendor && f.blocked.is_some()));
    assert!(scan
        .folders
        .iter()
        .any(|f| f.path == root.join("node_modules")));
    assert!(clean_current(&root, &vendor, &projects).is_err());
    assert!(vendor.join("autoload.php").is_file());
    assert_eq!(fs::read_to_string(shared.join("keep")).unwrap(), "safe");
}

#[test]
fn cached_display_cannot_authorize_a_changed_install() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let mut cache = size::SizeCache::default();
    let shown = cache.scan(&root, &projects, || false).folders.remove(0);
    let script = vendor.join("demo/pkg/script");
    let renamed = vendor.join("demo/pkg/renamed");
    fs::rename(&script, &renamed).unwrap();
    let stale = cache.scan(&root, &projects, || false).folders.remove(0);
    assert_eq!(shown, stale);
    assert_eq!(
        clean(
            &root,
            &vendor,
            &projects,
            &stale.revision.to_string(),
            stale.bytes
        )
        .unwrap_err(),
        removal::CHANGED
    );
    assert!(renamed.is_file());
    assert!(vendor.join("autoload.php").is_file());
    cache.invalidate(|p| p == vendor, false);
    let refreshed = cache.scan(&root, &projects, || false).folders.remove(0);
    assert_ne!(shown.revision, refreshed.revision);
    clean(
        &root,
        &vendor,
        &projects,
        &refreshed.revision.to_string(),
        refreshed.bytes,
    )
    .unwrap();
    assert!(!vendor.exists());
    assert!(root.join("composer.json").is_file());
}

#[test]
fn losing_the_lockfile_requires_a_new_confirmation() {
    let (_temp, root, vendor) = composer();
    let projects = project_outputs(std::iter::once(("app".into(), root.clone())));
    let lock = root.join("composer.lock");
    fs::write(&lock, "{}").unwrap();
    let shown = size::project_size(&root, &projects, || false)
        .folders
        .remove(0);
    assert!(!shown.missing_lockfile);
    fs::remove_file(lock).unwrap();
    let current = size::project_size(&root, &projects, || false)
        .folders
        .remove(0);
    assert!(current.missing_lockfile);
    assert!(current.blocked.is_none());
    assert!(clean(
        &root,
        &vendor,
        &projects,
        &shown.revision.to_string(),
        shown.bytes
    )
    .is_err());
    assert!(vendor.join("demo/pkg/script").is_file());
}
