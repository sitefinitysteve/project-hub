import SwiftUI

struct ChangesPane: View {
  let project: Project
  let hub: Workspace
  @State private var repo: Repository?
  @State private var file: Change?
  @State private var patch = ""
  @State private var problem: String?
  @State private var actionError: String?
  @State private var busy = false
  @State private var refresh = UUID()
  @Environment(\.scenePhase) private var phase

  var body: some View {
    VStack(spacing: 0) {
      Heading(project: project, title: "Changes") {
        if let repo {
          Label(repo.branch, systemImage: "arrow.triangle.branch")
            .font(.callout).foregroundStyle(Palette.muted).frame(maxWidth: 190)
        }
        ToolButton("arrow.clockwise", "Refresh Changes (⌘R)") { refresh = UUID() }.keyboardShortcut(
          "r")
        if project.commands.isEmpty {
          Button("Add Command…") { hub.edit(project) }
        }
      }
      if let problem {
        ContentUnavailableView("Git unavailable", systemImage: "folder", description: Text(problem))
      } else if let repo {
        if repo.files.isEmpty {
          ContentUnavailableView(
            "Working tree clean", systemImage: "checkmark.circle",
            description: Text("No staged or unstaged changes."))
        } else {
          HSplitView {
            ScrollView {
              LazyVStack(spacing: 1) {
                group(repo, staged: true)
                group(repo, staged: false)
              }.padding(.horizontal, 7).padding(.bottom, 12)
            }.frame(minWidth: 185, idealWidth: 245, maxWidth: 292)
              .background(Palette.bar)
            if let file {
              VStack(spacing: 0) {
                HStack {
                  Text(file.path).truncationMode(.middle).lineLimit(1).help(file.path)
                  Spacer()
                  Button(file.staged ? "Unstage" : "Stage") { toggle(file, root: repo.root) }
                    .disabled(busy || file.status == "!")
                }.padding(.horizontal, 13).frame(height: 40)
                Divider()
                DiffView(text: patch).id(file.id)
              }.frame(minWidth: 290, maxWidth: .infinity, maxHeight: .infinity)
            }
          }
          Divider()
          HStack {
            Text(repo.root).lineLimit(1).truncationMode(.middle)
            Spacer()
            Text(file.map { ($0.staged ? "Staged" : "Working tree") + " · " + $0.kind } ?? "")
          }.font(.callout).foregroundStyle(Palette.muted).padding(.horizontal, 16).frame(height: 40)
            .background(Palette.bar)
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .task(id: refresh) {
      repeat {
        if !busy { await update() }
        try? await Task.sleep(for: .seconds(3))
      } while !Task.isCancelled && phase == .active
    }
    .onChange(of: phase) { if phase == .active { refresh = UUID() } }
    .alert(
      "Git could not update the index",
      isPresented: Binding(get: { actionError != nil }, set: { _ in actionError = nil })
    ) {
      Button("OK") { actionError = nil }
    } message: {
      Text(actionError ?? "")
    }
  }

  private func group(_ repo: Repository, staged: Bool) -> some View {
    let items = repo.files.filter { $0.staged == staged }
    return Section {
      ForEach(items) { entry in
        FileRow(
          change: entry, selected: entry == file,
          choose: {
            if file != entry {
              file = entry
              patch = ""
              refresh = UUID()
            }
          }, toggle: { toggle(entry, root: repo.root) }
        )
        .disabled(busy)
      }
    } header: {
      HStack {
        Text(staged ? "STAGED" : "CHANGES").tracking(0.7)
        Spacer()
        Text("\(items.count)").monospacedDigit()
      }.font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted)
        .padding(.horizontal, 9).padding(.top, 16).padding(.bottom, 7)
    }
  }

  private func toggle(_ entry: Change, root: String) {
    guard !busy else { return }
    busy = true
    Task {
      do {
        try await Git.toggle(entry, in: root)
        if file == entry {
          file = Change(
            path: entry.path, original: entry.original, status: entry.status, staged: !entry.staged)
          patch = ""
        }
      } catch { actionError = error.localizedDescription }
      busy = false
      refresh = UUID()
    }
  }

  private func update() async {
    do {
      let snapshot = try await Git.status(in: project.path)
      guard !Task.isCancelled, !busy else { return }
      problem = nil
      let selected = snapshot.files.first { $0.id == file?.id } ?? snapshot.files.first
      if repo != snapshot { repo = snapshot }
      if file != selected {
        file = selected
        patch = ""
      }
      if let selected {
        let text: String
        do { text = try await Git.diff(selected, in: snapshot.root) } catch {
          text = error.localizedDescription
        }
        if !Task.isCancelled && !busy && file == selected && patch != text { patch = text }
      }
    } catch {
      if !Task.isCancelled {
        repo = nil
        problem = error.localizedDescription
      }
    }
  }
}

struct FileRow: View {
  let change: Change
  let selected: Bool
  let choose: () -> Void
  let toggle: () -> Void
  @State private var hover = false
  private var tint: Color {
    switch change.status {
    case "D", "!": .red
    case "A", "U": Palette.accent
    case "M": .orange
    default: .cyan
    }
  }

  var body: some View {
    HStack(spacing: 5) {
      Button(action: choose) {
        HStack(spacing: 7) {
          Image(systemName: "doc").font(.callout).foregroundStyle(.secondary)
          Text((change.path as NSString).lastPathComponent).truncationMode(.middle)
          let directory = (change.path as NSString).deletingLastPathComponent
          if !directory.isEmpty {
            Text(directory).font(.caption).foregroundStyle(.secondary).truncationMode(.head)
              .layoutPriority(-1)
          }
          Spacer(minLength: 0)
        }.lineLimit(1).frame(height: 29).contentShape(Rectangle())
      }.buttonStyle(.plain)
      if hover && change.status != "!" {
        ToolButton(
          change.staged ? "minus" : "plus", change.staged ? "Unstage" : "Stage", action: toggle)
      } else {
        Text(change.status).font(.system(size: 11, weight: .semibold, design: .monospaced))
          .foregroundStyle(tint).frame(width: 23)
      }
    }.padding(.leading, 10).padding(.trailing, 3)
      .background(.white.opacity(hover ? 0.045 : 0), in: RoundedRectangle(cornerRadius: 6))
      .rowBackground(selected).onHover { hover = $0 }.help(change.kind + " · " + change.path)
  }
}
