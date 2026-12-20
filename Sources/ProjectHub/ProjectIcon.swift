import SwiftUI

nonisolated enum IconFinder {
  static func candidates(in folder: String) -> [URL] {
    let root = URL(filePath: folder, directoryHint: .isDirectory)
    let fm = FileManager.default
    let web = [
      "favicon.svg", "favicon-32.png", "favicon.png", "apple-touch-icon.png", "favicon.ico",
      "icon.png", "icon.svg",
    ]
    let catalogs = [
      "App_Resources/iOS", "ios/Runner", "ios/App/App", "ios", "macOS", "assets/AppIcons", "",
      root.lastPathComponent,
    ]
    let fixed = [
      "assets/icon.png", "assets/images/icon.png", "src-tauri/icons/icon.png",
      "assets/adaptive-icon.png",
      "android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png",
      "App_Resources/Android/src/main/res/mipmap-xxxhdpi/ic_launcher.png",
    ]
    var results = [URL]()
    func add(_ url: URL) {
      guard let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
        info.isRegularFile == true, (info.fileSize ?? 0) < 8_000_000
      else { return }
      results.append(url)
    }
    func scan(_ directory: URL) {
      for path in ["public", "", "static", "app", "src/app", "web"] {
        for name in web { add(directory.appending(path: path).appending(path: name)) }
      }
      for name in fixed { add(directory.appending(path: name)) }
      for path in catalogs {
        let catalog = directory.appending(path: path).appending(
          path: "Assets.xcassets/AppIcon.appiconset")
        let files =
          (try? fm.contentsOfDirectory(at: catalog, includingPropertiesForKeys: nil)) ?? []
        let icons = files.filter { $0.pathExtension.lowercased() == "png" }
        if let icon = icons.first(where: { $0.lastPathComponent == "120.png" })
          ?? icons.sorted(by: { $0.path < $1.path }).first
        {
          add(icon)
        }
      }
    }
    scan(root)
    if results.isEmpty {
      let children =
        (try? fm.contentsOfDirectory(
          at: root, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
          options: .skipsHiddenFiles)) ?? []
      let ranked = children.filter { child in
        guard
          !["node_modules", "vendor", "build", "target", "dist", "Pods"].contains(
            child.lastPathComponent),
          let info = try? child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        else { return false }
        return info.isDirectory == true && info.isSymbolicLink != true
      }.sorted { $0.lastPathComponent < $1.lastPathComponent }
      for child in ranked.prefix(20) {
        scan(child)
        if !results.isEmpty { break }
      }
    }
    return results
  }
}

struct ProjectIcon: View {
  let project: Project
  let color: Color
  @State private var image: NSImage?
  var body: some View {
    Group {
      if let image {
        Image(nsImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 3))
      } else {
        Image(systemName: "folder.fill").foregroundStyle(color)
      }
    }.frame(width: 16, height: 16)
      .task(id: project.iconPath) {
        let path = project.path
        let custom = project.iconPath
        let icon = await Task.detached(priority: .utility) { () -> Data? in
          let urls = (custom.map { [URL(filePath: $0)] } ?? []) + IconFinder.candidates(in: path)
          for url in urls {
            guard let source = NSImage(contentsOf: url), source.isValid else { continue }
            let thumb = NSImage(size: NSSize(width: 40, height: 40))
            thumb.lockFocus()
            source.draw(in: NSRect(x: 0, y: 0, width: 40, height: 40))
            thumb.unlockFocus()
            if let data = thumb.tiffRepresentation { return data }
          }
          return nil as Data?
        }.value
        guard !Task.isCancelled else { return }
        image = icon.flatMap { NSImage(data: $0) }
      }
  }
}
