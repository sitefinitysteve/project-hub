import CoreServices
import Foundation

nonisolated struct FilePattern {
  private let parts: [String]
  init(_ pattern: String) {
    parts = pattern.split(separator: "/").map(String.init)
  }

  func matches(_ path: String) -> Bool {
    let names = path.split(separator: "/").map(String.init)
    // Reachable pattern positions after each path component. ** matches
    // zero or more entire components, including in src/**/*.ts.
    var positions: Set<Int> = [0]
    for name in names {
      for i in parts.indices where positions.contains(i) && parts[i] == "**" {
        positions.insert(i + 1)
      }
      var next = Set<Int>()
      for i in positions where i < parts.count {
        if parts[i] == "**" {
          next.insert(i)
        } else if fnmatch(parts[i], name, 0) == 0 {
          next.insert(i + 1)
        }
      }
      positions = next
      if positions.isEmpty { return false }
    }
    return positions.contains { parts[$0...].allSatisfy { $0 == "**" } }
  }
}

final class FileWatch {
  private var stream: FSEventStreamRef?
  private var pending: Task<Void, Never>?
  private let prefix: String
  private let patterns: [FilePattern]
  private let changed: () -> Void

  init?(directory: String, patterns: [String], changed: @escaping () -> Void) {
    // Foundation shortens /private/var to /var, but FSEvents uses the physical path.
    guard let resolved = realpath(directory, nil) else { return nil }
    defer { free(resolved) }
    let root = String(cString: resolved)
    self.prefix = root == "/" ? root : root + "/"
    self.patterns = patterns.map(FilePattern.init)
    self.changed = changed
    var context = FSEventStreamContext(
      version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil,
      copyDescription: nil)
    let callback: FSEventStreamCallback = { _, info, count, paths, _, _ in
      guard let info else { return }
      let watcher = Unmanaged<FileWatch>.fromOpaque(info).takeUnretainedValue()
      let values = paths.assumingMemoryBound(to: UnsafePointer<CChar>.self)
      let batch = (0..<count).map { String(cString: values[$0]) }
      MainActor.assumeIsolated { watcher.receive(batch) }
    }
    let flags = kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer
    guard
      let stream = FSEventStreamCreate(
        nil, callback, &context, [root] as CFArray,
        FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.25, FSEventStreamCreateFlags(flags))
    else { return nil }
    self.stream = stream
    FSEventStreamSetDispatchQueue(stream, .main)
    guard FSEventStreamStart(stream) else { return nil }
  }

  private func receive(_ paths: [String]) {
    for path in paths where path.hasPrefix(prefix) {
      let local = String(path.dropFirst(prefix.count))
      guard !local.hasPrefix(".git/"), patterns.contains(where: { $0.matches(local) }) else {
        continue
      }
      pending?.cancel()
      pending = Task { [weak self] in
        try? await Task.sleep(for: .milliseconds(450))
        if !Task.isCancelled { self?.changed() }
      }
      return
    }
  }

  isolated deinit {
    pending?.cancel()
    if let stream {
      FSEventStreamStop(stream)
      FSEventStreamInvalidate(stream)
      FSEventStreamRelease(stream)
    }
  }
}
