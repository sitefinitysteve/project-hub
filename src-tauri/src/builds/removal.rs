// Keep an inventory only during the final uncached scan. Never recursively
// delete whatever happens to be at a pathname after verification.
use std::{
    ffi::OsString,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    path::Path,
};

pub(super) const CHANGED: &str = "Dependencies changed. Refresh and confirm the folder again.";

fn changed() -> io::Error {
    io::Error::other(CHANGED)
}

fn hash(value: impl Hash) -> u64 {
    let mut h = DefaultHasher::new();
    value.hash(&mut h);
    h.finish()
}

pub(super) struct Entry {
    name: OsString,
    depth: usize,
    directory: bool,
    stamp: platform::Stamp,
}

pub(super) fn record(
    path: &Path,
    depth: usize,
    meta: &fs::Metadata,
    plan: Option<&mut Vec<Entry>>,
) -> io::Result<u64> {
    if depth > 128 || !(meta.is_dir() || meta.is_file() || meta.is_symlink()) {
        return Err(changed());
    }
    let stamp = platform::stamp(path, meta, depth == 0)?;
    let digest = hash((path, &stamp));
    if let Some(entries) = plan {
        #[cfg(windows)]
        let stamp = platform::preflight(path, stamp)?;
        entries.push(Entry {
            name: path.file_name().ok_or_else(changed)?.to_owned(),
            depth,
            directory: meta.is_dir(),
            stamp,
        });
    }
    Ok(digest)
}

pub(super) fn remove(path: &Path, plan: &[Entry]) -> io::Result<()> {
    let (top, rest) = plan.split_first().ok_or_else(changed)?;
    if top.depth != 0 || !top.directory || path.file_name() != Some(&top.name) {
        return Err(changed());
    }
    // WalkDir emits a directory before its children. Refuse an incomplete
    // inventory instead of interpreting an orphan as a sibling.
    if plan.array_windows().any(|[previous, next]| {
        next.depth == 0 || next.depth > previous.depth + usize::from(previous.directory)
    }) {
        return Err(changed());
    }
    let parent = platform::Parent::open(path.parent().ok_or_else(changed)?)?;
    let mut remaining = rest.iter().peekable();
    parent.remove(top, &mut remaining)
}

type Remaining<'a> = std::iter::Peekable<std::slice::Iter<'a, Entry>>;

#[cfg(unix)]
mod platform {
    use super::*;
    use rustix::fs::{open, openat, statat, unlinkat, AtFlags, Mode, OFlags};
    use std::os::{fd::OwnedFd, unix::fs::MetadataExt};

    const DIRECTORY: OFlags = OFlags::RDONLY
        .union(OFlags::DIRECTORY)
        .union(OFlags::NOFOLLOW)
        .union(OFlags::CLOEXEC);

    #[derive(PartialEq, Hash)]
    pub(super) struct Stamp {
        device: u64,
        inode: u64,
        modified: (i64, i64),
        size: u64,
    }

    pub(super) fn stamp(_: &Path, meta: &fs::Metadata, _: bool) -> io::Result<Stamp> {
        Ok(Stamp {
            device: meta.dev(),
            inode: meta.ino(),
            modified: (meta.mtime(), meta.mtime_nsec()),
            size: meta.len(),
        })
    }

    pub(super) struct Parent(OwnedFd);

    impl Parent {
        pub(super) fn open(path: &Path) -> io::Result<Self> {
            Ok(Self(open(path, DIRECTORY, Mode::empty())?))
        }

        pub(super) fn remove(
            &self,
            entry: &Entry,
            remaining: &mut Remaining<'_>,
        ) -> io::Result<()> {
            let name = entry.name.as_os_str();
            let expected = &entry.stamp;
            let stat = statat(&self.0, name, AtFlags::SYMLINK_NOFOLLOW)?;
            if stat.st_dev as u64 != expected.device
                || stat.st_ino != expected.inode
                || (stat.st_mtime, stat.st_mtime_nsec) != expected.modified
                || stat.st_size as u64 != expected.size
            {
                return Err(changed());
            }
            if !entry.directory {
                // Unlink the directory entry itself, including package symlinks.
                return Ok(unlinkat(&self.0, name, AtFlags::empty())?);
            }
            let child = Self(openat(&self.0, name, DIRECTORY, Mode::empty())?);
            let opened = rustix::fs::fstat(&child.0)?;
            if opened.st_dev != stat.st_dev || opened.st_ino != stat.st_ino {
                return Err(changed());
            }
            while remaining
                .peek()
                .is_some_and(|next| next.depth > entry.depth)
            {
                let next = remaining.next().unwrap();
                child.remove(next, remaining)?;
            }
            let current = statat(&self.0, name, AtFlags::SYMLINK_NOFOLLOW)?;
            if current.st_dev != opened.st_dev || current.st_ino != opened.st_ino {
                return Err(changed());
            }
            Ok(unlinkat(&self.0, name, AtFlags::REMOVEDIR)?)
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    };
    use std::path::PathBuf;
    use windows_sys::Win32::Storage::FileSystem::*;

    fn open(path: &Path, access: u32, share: u32) -> io::Result<fs::File> {
        fs::OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES | access)
            .share_mode(share)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }

    fn identity(file: &fs::File) -> io::Result<(u32, u32, u32)> {
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: the file owns a live handle and info is a writable output buffer.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ))
    }

    #[derive(PartialEq, Hash)]
    pub(super) struct Stamp {
        created: u64,
        modified: u64,
        size: u64,
        id: Option<(u32, u32, u32)>,
    }

    fn metadata(meta: &fs::Metadata, id: Option<(u32, u32, u32)>) -> io::Result<Stamp> {
        if super::super::linked(meta) {
            return Err(changed());
        }
        Ok(Stamp {
            created: meta.creation_time(),
            modified: meta.last_write_time(),
            size: meta.len(),
            id,
        })
    }

    pub(super) fn stamp(path: &Path, meta: &fs::Metadata, top: bool) -> io::Result<Stamp> {
        let id = if top {
            Some(identity(&open(
                path,
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            )?)?)
        } else {
            None
        };
        metadata(meta, id)
    }

    // Check file sharing and delete permissions across the whole inventory
    // before removing anything. Keep the file ID for the final handle check.
    pub(super) fn preflight(path: &Path, stamp: Stamp) -> io::Result<Stamp> {
        let file = open(path, DELETE, FILE_SHARE_READ)?;
        let meta = file.metadata()?;
        let id = identity(&file)?;
        if meta.permissions().readonly() || metadata(&meta, stamp.id.map(|_| id))? != stamp {
            return Err(changed());
        }
        Ok(Stamp {
            id: Some(id),
            ..stamp
        })
    }

    pub(super) struct Parent {
        path: PathBuf,
        _ancestors: Vec<fs::File>,
    }

    impl Parent {
        pub(super) fn open(path: &Path) -> io::Result<Self> {
            // Keep ancestors open without delete sharing while resolving children.
            let mut handles = Vec::new();
            for dir in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
                let file = open(dir, 0, FILE_SHARE_READ | FILE_SHARE_WRITE)?;
                if super::super::linked(&file.metadata()?) {
                    return Err(changed());
                }
                handles.push(file);
            }
            Ok(Self {
                path: path.to_owned(),
                _ancestors: handles,
            })
        }

        pub(super) fn remove(
            &self,
            entry: &Entry,
            remaining: &mut Remaining<'_>,
        ) -> io::Result<()> {
            let path = self.path.join(&entry.name);
            let file = open(&path, DELETE, FILE_SHARE_READ)?;
            let id = Some(identity(&file)?);
            let meta = file.metadata()?;
            if meta.is_dir() != entry.directory || metadata(&meta, id)? != entry.stamp {
                return Err(changed());
            }
            let child = Self {
                path,
                _ancestors: Vec::new(),
            };
            while remaining
                .peek()
                .is_some_and(|next| next.depth > entry.depth)
            {
                let next = remaining.next().unwrap();
                child.remove(next, remaining)?;
            }
            let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
            // SAFETY: delete only the verified handle, using the matching Win32 buffer type.
            if unsafe {
                SetFileInformationByHandle(
                    file.as_raw_handle(),
                    FileDispositionInfo,
                    std::ptr::from_ref(&disposition).cast(),
                    size_of::<FILE_DISPOSITION_INFO>() as u32,
                )
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
    }
}
