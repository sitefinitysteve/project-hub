import SwiftUI

struct ScriptPicker: View {
  let hub: Workspace
  let request: ImportRequest
  var onImport: () -> Void = {}
  @Environment(\.dismiss) private var dismiss
  @State private var catalog = ScriptCatalog()
  @State private var loading = true
  @State private var selected = Set<UUID>()
  @State private var filter = ""
  @FocusState private var searching: Bool

  private var title: String {
    if request.targets.count == 1, let target = request.targets.first {
      return hub.projects.first { $0.id == target.id }?.name
        ?? URL(filePath: target.path).lastPathComponent
    }
    return "\(request.targets.count) projects"
  }

  var body: some View {
    VStack(spacing: 0) {
      SheetTitle(title: "Import Scripts", icon: "square.and.arrow.down", project: title)
      if !catalog.sources.isEmpty {
        FieldBox(active: searching) {
          Image(systemName: "magnifyingglass").foregroundStyle(Palette.muted)
          TextField("Filter scripts", text: $filter).focused($searching)
          if !filter.isEmpty {
            ToolButton("xmark.circle.fill", "Clear filter") { filter = "" }
          }
        }.padding(.horizontal, 24).padding(.bottom, 16)
      }
      Divider()
      if loading {
        ProgressView().frame(maxHeight: .infinity)
      } else if catalog.sources.isEmpty {
        ContentUnavailableView(
          "No scripts found", systemImage: "doc.text.magnifyingglass",
          description: Text(
            catalog.warnings.first
              ?? "Add scripts to package.json or composer.json, or add a command manually."))
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach($catalog.sources) { $source in
              if let project = hub.projects.first(where: { $0.id == source.projectID }) {
                section($source, project: project)
              }
            }
            if catalog.sources.allSatisfy({ matching($0).isEmpty }) {
              Text("No matching scripts").foregroundStyle(Palette.muted).padding()
            }
            ForEach(catalog.warnings, id: \.self) { warning in
              Text(warning).foregroundStyle(.orange).padding()
            }
          }.padding(.horizontal, 16).padding(.bottom, 12)
        }
      }
      Divider()
      HStack(spacing: 9) {
        Text("Scripts stay stopped until you run them.").font(.callout).foregroundStyle(
          Palette.muted)
        Spacer()
        Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(SheetButton())
        Button(selected.isEmpty ? "Import" : "Import \(selected.count)") {
          if hub.importScripts(catalog, selected: selected) {
            dismiss()
            onImport()
          }
        }.keyboardShortcut(.defaultAction).buttonStyle(SheetButton(primary: true)).disabled(
          selected.isEmpty)
      }.padding(.horizontal, 24).frame(height: 68).background(Palette.bar)
    }.frame(width: 600, height: min(600, (NSScreen.main?.visibleFrame.height ?? 800) - 100))
      .background(Palette.panel)
      .task {
        if let initial = request.catalog {
          catalog = initial
        } else {
          catalog = await ScriptCatalog.scan(request.targets)
        }
        loading = false
      }
  }

  private func matching(_ source: ScriptSource) -> [ManifestScript] {
    source.scripts.filter {
      filter.isEmpty || source.path.localizedCaseInsensitiveContains(filter)
        || source.runner.command($0.name).localizedCaseInsensitiveContains(filter)
        || $0.body.localizedCaseInsensitiveContains(filter)
    }
  }

  @ViewBuilder private func section(_ binding: Binding<ScriptSource>, project: Project) -> some View
  {
    let source = binding.wrappedValue
    let scripts = matching(source)
    let available = Set(scripts.filter { !source.isSaved($0, in: project) }.map(\.id))
    let all = available.isSubset(of: selected)
    if !scripts.isEmpty {
      HStack(spacing: 10) {
        Label(
          (request.targets.count > 1 ? project.name + "/" : "") + source.path,
          systemImage: "doc.text"
        )
        .font(.system(size: 12, weight: .semibold)).lineLimit(1).truncationMode(.middle)
        Spacer()
        if source.runner != .composer {
          Picker("Package manager", selection: binding.runner) {
            ForEach(ScriptRunner.allCases.filter { $0 != .composer }, id: \.self) { runner in
              Text(runner.rawValue).tag(runner)
            }
          }.labelsHidden().frame(width: 92)
            .onChange(of: source.runner) { _, _ in
              let updated = binding.wrappedValue
              for item in updated.scripts where updated.isSaved(item, in: project) {
                selected.remove(item.id)
              }
            }
        }
        Button(all && !available.isEmpty ? "Deselect All" : "Select All") {
          if all { selected.subtract(available) } else { selected.formUnion(available) }
        }.buttonStyle(.plain).foregroundStyle(Palette.accent).disabled(available.isEmpty)
      }.padding(.horizontal, 9).padding(.top, 16).padding(.bottom, 8)
      ForEach(scripts) { script in
        let saved = !available.contains(script.id)
        let checked = selected.contains(script.id)
        Button {
          if checked { selected.remove(script.id) } else { selected.insert(script.id) }
        } label: {
          HStack(spacing: 12) {
            Image(systemName: checked || saved ? "checkmark.square.fill" : "square")
              .font(.system(size: 16)).foregroundStyle(checked ? Palette.accent : Palette.muted)
            VStack(alignment: .leading, spacing: 4) {
              Text(source.runner.command(script.name)).font(
                .system(size: 13, weight: .medium, design: .monospaced))
              Text(script.body).lineLimit(1).font(.callout).foregroundStyle(Palette.muted)
            }
            Spacer()
            if saved { Text("Already added").font(.caption).foregroundStyle(.secondary) }
          }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
            .background(
              checked ? Palette.accent.opacity(0.10) : .clear, in: RoundedRectangle(cornerRadius: 7)
            )
            .contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(saved).help(script.body)
          .accessibilityAddTraits(checked || saved ? .isSelected : [])
      }
    }
  }
}
