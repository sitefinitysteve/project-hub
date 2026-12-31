use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Editor {
    pub name: &'static str,
    pub path: PathBuf,
}

struct Known {
    name: &'static str,
    /// macOS bundle names. JetBrains IDEs also use these as Windows folder names.
    names: &'static [&'static str],
    #[cfg(any(windows, test))]
    folder: Option<&'static str>,
    #[cfg(any(windows, test))]
    exe: &'static str,
    /// Command-line launcher that installers add to PATH.
    #[cfg(any(windows, test))]
    command: &'static str,
}

macro_rules! known {
    ($name:literal, $names:expr, $folder:expr, $exe:literal, $command:literal) => {
        Known {
            name: $name,
            names: &$names,
            #[cfg(any(windows, test))]
            folder: $folder,
            #[cfg(any(windows, test))]
            exe: $exe,
            #[cfg(any(windows, test))]
            command: $command,
        }
    };
}

/// The first installed editor is the default. JetBrains IDEs have no fixed Windows folder
/// because their installer adds the version to its name.
#[rustfmt::skip]
const KNOWN: &[Known] = &[
    known!("VS Code", ["Visual Studio Code"], Some("Microsoft VS Code"), "Code.exe", "code"),
    known!("VS Code Insiders", ["Visual Studio Code - Insiders"], Some("Microsoft VS Code Insiders"), "Code - Insiders.exe", "code-insiders"),
    known!("Cursor", ["Cursor"], Some("cursor"), "Cursor.exe", "cursor"),
    known!("Windsurf", ["Windsurf"], Some("Windsurf"), "Windsurf.exe", "windsurf"),
    known!("VSCodium", ["VSCodium"], Some("VSCodium"), "VSCodium.exe", "codium"),
    known!("Zed", ["Zed"], Some("Zed"), "Zed.exe", "zed"),
    known!("Kiro", ["Kiro"], Some("Kiro"), "Kiro.exe", "kiro"),
    known!("Trae", ["Trae"], Some("Trae"), "Trae.exe", "trae"),
    known!("Antigravity", ["Antigravity IDE"], Some("Antigravity IDE"), "Antigravity IDE.exe", "antigravity-ide"),
    known!("Sublime Text", ["Sublime Text"], Some("Sublime Text"), "sublime_text.exe", "subl"),
    known!("PhpStorm", ["PhpStorm"], None, "phpstorm64.exe", "phpstorm"),
    known!("WebStorm", ["WebStorm"], None, "webstorm64.exe", "webstorm"),
    known!("IntelliJ IDEA", ["IntelliJ IDEA", "IntelliJ IDEA Ultimate", "IntelliJ IDEA CE", "IntelliJ IDEA Community Edition"], None, "idea64.exe", "idea"),
    known!("PyCharm", ["PyCharm", "PyCharm Professional Edition", "PyCharm CE", "PyCharm Community Edition"], None, "pycharm64.exe", "pycharm"),
    known!("Rider", ["Rider", "JetBrains Rider"], None, "rider64.exe", "rider"),
    known!("GoLand", ["GoLand"], None, "goland64.exe", "goland"),
    known!("CLion", ["CLion"], None, "clion64.exe", "clion"),
    known!("RubyMine", ["RubyMine"], None, "rubymine64.exe", "rubymine"),
    known!("RustRover", ["RustRover"], None, "rustrover64.exe", "rustrover"),
    known!("DataGrip", ["DataGrip"], None, "datagrip64.exe", "datagrip"),
];

/// Finds the entry called `name`, or the newest `name <version>`. Any other suffix is a
/// different product, such as VS Code Insiders.
fn newest(entries: &[(String, PathBuf)], names: &[&str]) -> Vec<PathBuf> {
    let mut found: Vec<_> = entries
        .iter()
        .filter_map(|(entry, path)| {
            names.iter().find_map(|name| {
                let rest = entry.strip_prefix(name)?;
                let version = if rest.is_empty() {
                    vec![]
                } else {
                    rest.strip_prefix(' ')?
                        .split('.')
                        .map(|part| part.parse::<u32>().ok())
                        .collect::<Option<Vec<_>>>()?
                };
                Some((version, path.clone()))
            })
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|(_, path)| path).collect()
}

fn entries(dir: &Path) -> Vec<(String, PathBuf)> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().into_owned(),
                entry.path(),
            )
        })
        .collect()
}

#[cfg(any(not(windows), test))]
fn bundles(roots: &[PathBuf]) -> Vec<Editor> {
    let apps: Vec<_> = roots
        .iter()
        .flat_map(|root| entries(root))
        .filter_map(|(name, path)| Some((name.strip_suffix(".app")?.to_owned(), path)))
        .collect();
    KNOWN
        .iter()
        .filter_map(|editor| {
            Some(Editor {
                name: editor.name,
                path: newest(&apps, editor.names)
                    .into_iter()
                    .find(|path| path.is_dir())?,
            })
        })
        .collect()
}

#[cfg(any(windows, test))]
fn executables(roots: &[PathBuf], path: &[PathBuf]) -> Vec<Editor> {
    let folders: Vec<_> = roots
        .iter()
        .flat_map(|root| [entries(root), entries(&root.join("JetBrains"))])
        .flatten()
        .collect();
    KNOWN
        .iter()
        .filter_map(|editor| {
            let installed = match editor.folder {
                Some(folder) => roots
                    .iter()
                    .map(|root| root.join(folder).join(editor.exe))
                    .find(|exe| exe.is_file()),
                None => newest(&folders, editor.names)
                    .into_iter()
                    .map(|dir| dir.join("bin").join(editor.exe))
                    .find(|exe| exe.is_file()),
            };
            // For a custom install folder, follow the launcher on PATH. It sits in `bin` or
            // `resources\app\bin` below the application.
            let exe = installed.or_else(|| {
                path.iter()
                    .filter(|dir| {
                        dir.is_absolute()
                            && (dir.join(format!("{}.cmd", editor.command)).is_file()
                                || dir.join(editor.exe).is_file())
                    })
                    .flat_map(|dir| dir.ancestors().take(4))
                    .map(|dir| dir.join(editor.exe))
                    .find(|exe| exe.is_file())
            })?;
            Some(Editor {
                name: editor.name,
                path: exe,
            })
        })
        .collect()
}

#[cfg(not(windows))]
pub fn installed() -> Vec<Editor> {
    let mut roots = vec![PathBuf::from("/Applications")];
    roots.extend(dirs::home_dir().map(|home| home.join("Applications")));
    bundles(&roots)
}

#[cfg(windows)]
pub fn installed() -> Vec<Editor> {
    use std::env;
    let roots: Vec<_> = dirs::data_local_dir()
        .map(|dir| dir.join("Programs"))
        .into_iter()
        .chain(
            ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
                .into_iter()
                .filter_map(env::var_os)
                .map(PathBuf::from),
        )
        .collect();
    let path: Vec<_> = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect())
        .unwrap_or_default();
    executables(&roots, &path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn file(path: PathBuf) -> PathBuf {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "").unwrap();
        path
    }

    #[test]
    fn finds_windows_editors_in_install_folders_and_through_path() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Programs");
        let insiders = file(
            root.join("Microsoft VS Code Insiders")
                .join("Code - Insiders.exe"),
        );
        let storm = |version: &str| {
            root.join("JetBrains")
                .join(format!("PhpStorm {version}"))
                .join("bin")
                .join("phpstorm64.exe")
        };
        file(storm("2025.3"));
        let newest = file(storm("2025.10"));
        let custom = temp.path().join("Tools").join("Cursor");
        let cursor = file(custom.join("Cursor.exe"));
        let bin = custom.join("resources").join("app").join("bin");
        file(bin.join("cursor.cmd"));
        // An unrelated Code.exe near a PATH entry is not VS Code.
        file(custom.join("Code.exe"));

        let editor = |name, path| Editor { name, path };
        assert_eq!(
            executables(std::slice::from_ref(&root), &[bin]),
            [
                editor("VS Code Insiders", insiders),
                editor("Cursor", cursor),
                editor("PhpStorm", newest),
            ]
        );
        assert!(executables(&[temp.path().join("missing")], &[]).is_empty());
    }

    #[test]
    fn finds_mac_bundles_without_confusing_editions() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = |name: &str| {
            let path = temp.path().join(name);
            fs::create_dir(&path).unwrap();
            path
        };
        let insiders = bundle("Visual Studio Code - Insiders.app");
        bundle("Finder Open In VSCode.app");
        bundle("Antigravity.app");
        let found = bundles(&[temp.path().into()]);
        assert_eq!(
            found,
            [Editor {
                name: "VS Code Insiders",
                path: insiders
            }]
        );
        bundle("Visual Studio Code.app");
        assert_eq!(bundles(&[temp.path().into()])[0].name, "VS Code");
    }
}
