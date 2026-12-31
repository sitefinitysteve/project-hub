import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { Fragment } from 'react'
import {
  HardDrive,
  FlaskConical,
  Eye,
  Copy,
  ChevronRight,
  ChevronDown,
  Folder,
  FolderPlus,
  FolderOpen,
  CodeXml,
  Settings2,
  Search,
  Ellipsis,
  Plus,
  GitBranch,
  Files,
  GripVertical,
  Play,
  Square,
  Columns2,
  RotateCw,
  Eraser,
  SquarePen,
  Download,
  Image,
  Trash2,
  CircleArrowUp,
  Globe,
  ExternalLink,
  X,
  TextCursorInput,
} from 'lucide-react'

import { appName, appTargets, title, type CommandSpec, type Project } from './model'
import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useProjectOrder, type SidebarItem } from './projectOrder'
import { sessions } from './sessions'
import { allProjectsSize, sidebarSizeLabel } from './builds'
import { lazy, useEffect, useState, Suspense } from 'react'
import { createWorkspace, windows, mod, updatesEnabled } from './workspace'
import SidebarChanges from './SidebarChanges'
import { TestRow, TestIndicator } from './TestRow'

import CommandPane from './CommandPane'

import logo from '../src-tauri/icons/128x128@2x.png'
const TestResults = lazy(() => import('./TestResults'))
const TestDialog = lazy(() => import('./TestDialog'))
const Changes = lazy(() => import('./Changes'))
const Explorer = lazy(() => import('./ExplorerPane'))
const Editor = lazy(() => import('./Editor'))
const OpenInSettings = lazy(() => import('./OpenInSettings'))
const BuildStorage = lazy(() => import('./BuildStorage'))
const AgentSettings = lazy(() => import('./AgentSettings'))
const ContextPreview = lazy(() => import('./ContextPreview'))
const colors = ['#60c7ee', '#ae95fa', '#f3ab61', '#60d6ac', '#ec79b4']

type Workspace = ReturnType<typeof createWorkspace>

const ProjectChangesRow = observer(function ProjectChangesRow({
  project,
  summaries,
  narrow,
  chosen,
  onSelect,
}: {
  project: Project
  summaries: Workspace['sidebar']['summaries']
  narrow: boolean
  chosen: boolean
  onSelect: (p: Project, id: string) => void
}) {
  return (
    <SidebarChanges
      summary={summaries.get(project.path)}
      narrow={narrow}
      onClick={() => onSelect(project, project.id)}
      className={clsx({ chosen })}
    />
  )
})

const CommandRow = observer(function CommandRow({
  project,
  command,
  chosen,
  visiblePane,
  shortcut,
  onPopup,
  onSelect,
  onRun,
}: {
  project: Project
  command: CommandSpec
  chosen: boolean
  visiblePane: boolean
  shortcut?: number
  onPopup: (e: React.MouseEvent, p: Project, c?: CommandSpec) => void
  onSelect: (p: Project, id: string, split?: boolean) => void
  onRun: (id: string, restart?: boolean) => void
}) {
  const session = sessions.get(command.id)
  const phase = session?.phase
  const active = session?.active
  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault()
        onPopup(event, project, command)
      }}
      className={clsx('row sub', { chosen, visiblePane })}
    >
      <button
        title={command.script}
        onClick={(event) => onSelect(project, command.id, event.shiftKey)}
      >
        <i className={clsx('dot', phase)} />
        <span className="ellipsis">{command.name}</span>
      </button>
      {phase === 'Running' ? (
        <button
          title="Restart"
          aria-label={'Restart ' + command.name}
          onClick={() => onRun(command.id, true)}
          className="restart"
        >
          <RotateCw />
        </button>
      ) : null}
      <button
        title={active ? 'Stop' : 'Run'}
        onClick={() => onRun(command.id)}
        className={clsx('quick', { active })}
      >
        {active ? <Square /> : <Play />}
      </button>
      {shortcut ? (
        <small className="shortcut">
          {mod}
          {shortcut}
        </small>
      ) : null}
    </div>
  )
})

function ReorderGrip({
  label,
  index,
  move,
  onPointerDown,
  disabled,
}: {
  label: string
  index: number
  move: (from: number, to: number, handle: HTMLElement) => void
  onPointerDown?: React.PointerEventHandler<HTMLButtonElement>
  disabled?: boolean
}) {
  return (
    <button
      disabled={disabled}
      aria-label={'Reorder ' + label}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      title={'Drag to reorder · ' + (windows ? 'Alt' : 'Option') + ' + ↑ or ↓'}
      onPointerDown={onPointerDown}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
        event.preventDefault()
        move(index, index + (event.key === 'ArrowUp' ? -1 : 1), event.currentTarget)
      }}
      className="project-grip"
    >
      <GripVertical />
    </button>
  )
}

const ProjectItems = observer(function ProjectItems({
  workspace,
  p,
  items,
  commandShortcut,
}: {
  workspace: Workspace
  p: Project
  items: SidebarItem[]
  commandShortcut: Map<string, number>
}) {
  const { state, tests, select, popup, run, moveItem } = workspace
  const { selected, view, sidebarSize } = state
  const testsChosen = selected === p.id && view === 'tests'
  const rows = testsChosen || tests.visible(p) ? items : items.filter((item) => item.id !== 'tests')
  const visibleIds = rows.map((item) => item.id)
  const enabled = rows.length > 1 && workspace.canReorderItems.get()
  function move(from: number, to: number, handle?: HTMLElement) {
    void moveItem(p, visibleIds, from, to, handle)
  }
  const { source, gap, begin, projectList, projectPreview, preventDragClick } = useProjectOrder(
    enabled,
    move,
    JSON.stringify(visibleIds),
  )
  return (
    <>
      <div ref={projectList} onClickCapture={preventDragClick}>
        {rows.map(({ id, label, command: c }, i) => (
          <div
            key={id}
            className={clsx('project-item', {
              moving: source === i,
              'drop-before': gap === i,
              'drop-after': gap === rows.length && i === gap - 1,
            })}
            onPointerDown={(event) => begin(event, i)}
          >
            {c ? (
              <CommandRow
                project={p}
                command={c}
                chosen={selected === c.id}
                visiblePane={!!(workspace.command.get() && workspace.layout.get()?.has(c.id))}
                shortcut={commandShortcut.get(c.id)}
                onPopup={popup}
                onSelect={select}
                onRun={run}
              />
            ) : id === 'changes' ? (
              <ProjectChangesRow
                project={p}
                summaries={workspace.sidebar.summaries}
                narrow={sidebarSize < 260}
                chosen={selected === p.id && view === 'changes'}
                onSelect={select}
              />
            ) : (
              <TestRow
                project={p}
                tests={tests}
                chosen={testsChosen}
                onSelect={() => void select(p, p.id, false, 'tests')}
                onLeave={() => void select(p, p.id)}
              />
            )}
            {enabled && <ReorderGrip label={label} index={i} move={move} />}
          </div>
        ))}
      </div>
      <div
        ref={projectPreview}
        hidden={source < 0}
        aria-hidden="true"
        className="project-preview ellipsis"
      >
        {rows[source]?.label}
      </div>
    </>
  )
})

const ProjectBuildFooter = observer(function ProjectBuildFooter({
  project,
  builds,
}: {
  project: Project
  builds: Workspace['builds']
}) {
  const info = builds.usage.get(project.id)
  return (
    <div className="build-footer">
      <button
        aria-haspopup="dialog"
        aria-label={`Project Size for ${title(project)} · ${sidebarSizeLabel(info)}`}
        disabled={!info}
        title={'Project storage · ' + project.path}
        onClick={() => {
          builds.state.selectedId = project.id
        }}
        className="row sub"
      >
        <HardDrive />
        Project Size
        <span className="spacer" />
        <small>{sidebarSizeLabel(info)}</small>
      </button>
    </div>
  )
})

const StorageTotal = observer(function StorageTotal({
  projects,
  usage,
}: {
  projects: Project[]
  usage: Workspace['builds']['usage']
}) {
  return (
    <div
      className="storage-total"
      title="Combined size of all saved project folders. Nested projects count once. ≥ means some files were unavailable."
    >
      <HardDrive />
      <span>All Projects</span>
      <strong>{allProjectsSize(projects, usage)}</strong>
    </div>
  )
})

const RunningCount = observer(function RunningCount({ workspace }: { workspace: Workspace }) {
  const count = workspace.running.get().length
  return count ? <small className="ellipsis">{count} running</small> : null
})

export default observer(function App() {
  const [workspace] = useState(createWorkspace)
  useEffect(workspace.mount, [workspace])
  const {
    state,
    updates,
    builds,
    tests,
    sidebar,
    projectView,
    reorderDone,
    icons,
    copiedContext,
    connectAgents,
    toggleProject,
    popup,
    moveProject,
    run,
    select,
    focusPane,
    closePane,
    add,
    update,
    nextImport,
    explore,
    report,
    chooseIcon,
    remove,
    resizePanes,
    resizeSidebar,
    startReordering,
    updateAndRestart,
  } = workspace
  const {
    version,
    view,
    projects,
    filter,
    selected,
    error,
    loaded,
    about,
    dragging,
    cleaning,
    agentsOpen,
    contextId,
    transferring,
    reordering,
    editor,
    menu,
    sidebarSize,
    hardwareAcceleration,
  } = state
  const { available, checking, installing, installed, status: updateStatus } = updates.state
  const { checkForUpdates } = updates
  const { usage, refresh: refreshBuilds } = builds
  const { selectedId: buildId, refreshing: refreshingBuilds } = builds.state
  const testProject = projects.find((p) => p.id === tests.dialog.id)
  const buildProject = projects.find((p) => p.id === buildId)
  const { updateSummary, refreshPath, prefetch, schedulePrefetch, cancelPrefetch } = sidebar
  const project = workspace.project.get()
  const command = workspace.command.get()
  const commands = workspace.commands.get()
  const commandShortcut = new Map<string, number>()
  for (let i = 0; i < Math.min(9, commands.length); i++) commandShortcut.set(commands[i].id, i + 1)
  const activeProjects = workspace.activeProjects.get()
  const layout = workspace.layout.get()
  const visible = workspace.visible.get()
  const canReorder = workspace.canReorder.get()
  const updateLabel = workspace.updateLabel.get()
  const { source, gap, begin, projectList, projectPreview } = useProjectOrder(
    canReorder,
    moveProject,
  )

  return (
    <div
      inert={transferring}
      onPointerDown={() => {
        state.menu = undefined
      }}
      style={{ '--sidebar': sidebarSize + 'px' } as React.CSSProperties}
      className={clsx('app', { dragging })}
    >
      <aside inert={about || !!testProject} className="sidebar">
        <div data-tauri-drag-region="" className="brand">
          Project Hub
        </div>
        {reordering ? (
          <div inert={installing} className="inline reorder-header">
            <b>Reorder Projects</b>
            <button
              ref={reorderDone}
              onClick={() => {
                state.reordering = false
              }}
              className="mint"
            >
              Done
            </button>
          </div>
        ) : (
          <div inert={installing} className="search">
            <Search />
            <input
              value={filter ?? ''}
              onChange={(event) => {
                state.filter = event.target.value
              }}
              placeholder="Filter projects and commands"
              aria-label="Filter projects and commands"
            />
            {filter ? (
              <button
                onClick={() => {
                  state.filter = ''
                }}
              >
                <X />
              </button>
            ) : null}
          </div>
        )}
        <div ref={projectList} inert={installing} className="projects">
          {visible.map(({ p, i, items, expanded }) => (
            <section
              key={p.id}
              className={clsx({
                moving: source === i,
                'drop-before': gap === i,
                'drop-after': gap === projects.length && i === gap - 1,
              })}
            >
              <div
                onContextMenu={(event) => {
                  event.preventDefault()
                  !reordering && popup(event, p)
                }}
                className="project row"
              >
                <button
                  disabled={reordering}
                  title={p.path}
                  aria-expanded={expanded}
                  onPointerEnter={() => {
                    if (!expanded && !reordering) {
                      schedulePrefetch(p.path)
                      void import('./Changes')
                    }
                  }}
                  onPointerLeave={() => cancelPrefetch(p.path)}
                  onPointerDown={() => {
                    if (!expanded && !reordering) prefetch(p.path)
                  }}
                  onFocus={() => {
                    if (!expanded && !reordering) schedulePrefetch(p.path)
                  }}
                  onBlur={() => cancelPrefetch(p.path)}
                  onClick={() => toggleProject(p.id)}
                >
                  {!reordering ? expanded ? <ChevronDown /> : <ChevronRight /> : null}
                  {icons.get(p.id) ? (
                    <img src={icons.get(p.id)} draggable="false" alt="" />
                  ) : (
                    <Folder color={colors[i % 5]} fill={colors[i % 5]} />
                  )}
                  <b className="ellipsis">{title(p)}</b>
                  {!expanded && !reordering && <TestIndicator project={p} tests={tests} />}
                  {!expanded && activeProjects.has(p.id) ? (
                    <i role="img" aria-label="Active command" className="dot Running" />
                  ) : null}
                </button>
                {reordering ? (
                  <ReorderGrip
                    disabled={!canReorder}
                    label={title(p)}
                    index={i}
                    move={moveProject}
                    onPointerDown={(event) => begin(event, i)}
                  />
                ) : (
                  <button title="Project options" onClick={(event) => popup(event, p)}>
                    <Ellipsis />
                  </button>
                )}
              </div>
              {expanded ? (
                <>
                  <ProjectItems
                    workspace={workspace}
                    p={p}
                    items={items}
                    commandShortcut={commandShortcut}
                  />
                  {!p.commands.length ? (
                    <button
                      onClick={() => {
                        state.editor = { project: p, mode: 'import' }
                      }}
                      className="row sub mint"
                    >
                      <Download />
                      Import Scripts…
                    </button>
                  ) : null}
                  <ProjectBuildFooter project={p} builds={builds} />
                </>
              ) : null}
            </section>
          ))}
          {filter && !visible.length ? <div className="empty">No matches</div> : null}
        </div>
        <div
          ref={projectPreview}
          hidden={!(source >= 0)}
          aria-hidden="true"
          className="project-preview ellipsis"
        >
          {projects[source] && title(projects[source])}
        </div>
        {projects.length > 0 && <StorageTotal projects={projects} usage={usage} />}
        <footer>
          {installing ? (
            <span role="status" className="ellipsis">
              {updateStatus}
            </span>
          ) : (
            <>
              <button onClick={() => add()} disabled={!loaded}>
                <FolderPlus />
                Add Project
              </button>
              <RunningCount workspace={workspace} />
              {available ? (
                <button
                  title={updateLabel}
                  aria-label={updateLabel}
                  disabled={checking || loaded === null}
                  onClick={updateAndRestart}
                  className="sidebar-update"
                >
                  <CircleArrowUp />
                </button>
              ) : null}
            </>
          )}
        </footer>
      </aside>
      <div onPointerDown={resizeSidebar} className="divider" />
      <main inert={about || installing || !!testProject}>
        <Suspense fallback={<div className="empty">Loading…</div>}>
          {project && command && layout ? (
            <div className={clsx('panes', { split: layout.panes.length > 1 })}>
              {layout.panes.map((pane, index) => (
                <Fragment key={pane.id}>
                  {index ? (
                    <div
                      title="Drag to resize · Double-click for equal widths"
                      onPointerDown={(event) => resizePanes(event, index)}
                      onDoubleClick={() => layout.balance()}
                      className="divider"
                    />
                  ) : null}
                  <CommandPane
                    id={pane.id}
                    active={selected === pane.id}
                    hardwareAcceleration={hardwareAcceleration}
                    style={{ flexGrow: pane.weight }}
                    mod={mod}
                    onFocus={() => focusPane(pane.id)}
                    onClose={() => closePane(pane.id)}
                  />
                </Fragment>
              ))}
            </div>
          ) : project && view === 'tests' ? (
            <TestResults key={project.id} project={project} tests={tests} />
          ) : project && view === 'explorer' ? (
            <Explorer
              key={project.id}
              project={project}
              ref={projectView}
              onSaved={() => refreshPath(project.path)}
            />
          ) : project ? (
            <Changes
              key={project.id}
              project={project}
              ref={projectView}
              onSummary={updateSummary}
            />
          ) : (
            <div className="welcome empty">
              <img src={logo} alt="" />
              <h1>Project Hub</h1>
              <p>Run commands and review Git changes in one place.</p>
              <button onClick={() => add()} disabled={!loaded} className="primary">
                <FolderPlus />
                Add Project
              </button>
              or drop a folder here
            </div>
          )}
        </Suspense>
      </main>
      {menu ? (
        <div
          style={{ top: menu.y + 'px', left: menu.x + 'px' }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            state.menu = undefined
          }}
          className="menu"
        >
          {menu.command ? (
            <>
              <button onClick={() => run(menu.command!.id)}>
                {sessions.get(menu.command!.id)?.active ? <Square /> : <Play />}{' '}
                {sessions.get(menu.command!.id)?.active ? 'Stop' : 'Run'}
              </button>
              <button
                onClick={() => {
                  state.contextId = menu.command!.id
                }}
              >
                <Copy />
                Copy Context for AI…
              </button>
              <button
                disabled={sessions.get(menu.command!.id)?.active}
                onClick={() => {
                  state.editor = { project: menu.project, mode: 'edit', command: menu.command }
                }}
              >
                <SquarePen />
                Edit Command…
              </button>
              {command && project === menu.project && !layout?.has(menu.command!.id) ? (
                <button onClick={() => select(menu.project, menu.command!.id, true)}>
                  <Columns2 />
                  Open Beside
                </button>
              ) : command && project === menu.project && layout ? (
                <button
                  title="Close this pane without stopping the command"
                  onClick={() => closePane(menu.command!.id)}
                >
                  <X />
                  Close Pane
                </button>
              ) : null}
              {sessions.get(menu.command!.id)?.term ? (
                <button
                  disabled={sessions.get(menu.command!.id)?.phase === 'Stopping'}
                  onClick={() => run(menu.command!.id, true)}
                >
                  <RotateCw />
                  Restart
                </button>
              ) : null}
              {sessions.get(menu.command!.id)?.clearable ? (
                <button onClick={() => sessions.get(menu.command!.id)?.clear()}>
                  <Eraser />
                  {sessions.get(menu.command!.id)?.active ? 'Clear Scrollback' : 'Clear Output'}
                </button>
              ) : null}
            </>
          ) : (
            <>
              <button onClick={() => explore(menu.project)}>
                <Files />
                Explorer
                <span className="spacer" />
                <small>{windows ? 'Ctrl+Shift+E' : '⇧⌘E'}</small>
              </button>
              <hr />
              <button
                onClick={() => {
                  state.editor = { project: menu.project, mode: 'edit' }
                }}
              >
                <Plus />
                Add Command…
              </button>
              <button
                onClick={() => {
                  state.editor = { project: menu.project, mode: 'import' }
                }}
              >
                <Download />
                Import Scripts…
              </button>
              {tests.runs.has(menu.project.id) && !tests.visible(menu.project) && (
                <button onClick={() => workspace.showTests(menu.project)}>
                  <Eye />
                  Show Tests
                </button>
              )}
              <button onClick={() => tests.openSettings(menu.project)}>
                <FlaskConical />
                Test Monitor…
              </button>
              <hr />
              <button
                onClick={() => {
                  state.editor = { project: menu.project, mode: 'rename' }
                }}
              >
                <TextCursorInput />
                Rename Project…
              </button>
              {projects.length > 1 ? (
                <button onClick={startReordering}>
                  <GripVertical />
                  Reorder Projects
                </button>
              ) : null}
              <button onClick={() => chooseIcon(menu.project)}>
                <Image />
                Choose Icon…
              </button>
              {menu.project.iconPath ? (
                <button onClick={() => update(menu.project, { iconPath: null })}>
                  Use Automatic Icon
                </button>
              ) : null}
              <hr />
              {appTargets.map((target) => (
                <button
                  key={target}
                  title={menu.project[target] || undefined}
                  onClick={() =>
                    invoke('open_project', { id: menu.project.id, target }).catch(report)
                  }
                >
                  {target === 'editorApp' ? <CodeXml /> : <FolderOpen />}
                  <span className="ellipsis">
                    Open in {appName(menu.project, target, windows, state.editors)}
                  </span>
                </button>
              ))}
              <button
                onClick={() => {
                  state.editor = { project: menu.project, mode: 'apps' }
                }}
              >
                <Settings2 />
                Configure Open In…
              </button>
            </>
          )}
          <hr />
          <button onClick={() => remove(menu.project, menu.command)}>
            <Trash2 />
            Remove {menu.command ? 'Command' : 'Project'} from List…
          </button>
        </div>
      ) : null}
      <Suspense fallback={null}>
        {testProject && (
          <div className="overlay">
            <TestDialog
              project={testProject}
              tests={tests}
              onSave={(testMonitor) => update(testProject, { testMonitor })}
            />
          </div>
        )}
        {buildProject && usage.has(buildId) ? (
          <BuildStorage
            refreshing={refreshingBuilds}
            project={buildProject}
            windows={windows}
            usage={usage.get(buildId)!}
            active={buildProject.commands.some((c) => sessions.get(c.id)?.active)}
            cleaning={cleaning}
            onCleaningChange={(value) => {
              state.cleaning = value
            }}
            onRefresh={refreshBuilds}
            onClose={() => {
              builds.state.selectedId = ''
            }}
          />
        ) : null}
        {agentsOpen ? (
          <div className="overlay">
            <AgentSettings
              projects={projects}
              onSave={connectAgents}
              onClose={() => {
                state.agentsOpen = false
              }}
            />
          </div>
        ) : null}
        {contextId ? (
          <div className="overlay">
            <ContextPreview
              id={contextId}
              onClose={() => {
                state.contextId = ''
              }}
              onCopied={copiedContext}
            />
          </div>
        ) : null}
        {editor ? (
          <div className="overlay">
            {editor.mode === 'apps' ? (
              <OpenInSettings
                project={editor.project}
                windows={windows}
                editors={state.editors}
                onSave={(patch) => editor && update(editor.project, patch)}
                onClose={nextImport}
              />
            ) : (
              <Editor
                key={editor.project.id + editor.mode}
                project={editor.project}
                mode={editor.mode}
                command={editor.command}
                initial={editor.initial}
                windows={windows}
                onSave={(patch) => editor && update(editor.project, patch)}
                onClose={nextImport}
              />
            )}
          </div>
        ) : null}
      </Suspense>
      {about ? (
        <div
          onClick={(event) => {
            if (event.target !== event.currentTarget) return
            !installing && (state.about = false)
          }}
          className="overlay"
        >
          <div role="dialog" aria-labelledby="about-title" className="modal about">
            <div className="about-heading">
              <img src={logo} alt="" />
              <div>
                <h2 id="about-title">Project Hub</h2>
                {version ? <small>Version {version}</small> : null}
              </div>
            </div>
            <div inert={installing} className="about-links">
              <button onClick={() => openUrl('https://www.sitefinitysteve.com')}>
                <Globe />
                <span>
                  Steve McNiven-Scott<small>SitefinitySteve</small>
                </span>
                <ExternalLink />
              </button>
              <button onClick={() => openUrl('https://github.com/sitefinitysteve/project-hub')}>
                <GitBranch /> View on GitHub <ExternalLink />
              </button>
            </div>
            {updatesEnabled ? (
              <div className="update-actions">
                <small role="status" hidden={!updateStatus}>
                  {updateStatus}
                </small>
                {available ? (
                  <button
                    disabled={checking || installing || loaded === null}
                    onClick={updateAndRestart}
                    className="primary"
                  >
                    <Download />
                    Update and Restart
                  </button>
                ) : !installed ? (
                  <button disabled={checking} onClick={checkForUpdates}>
                    <RotateCw />
                    Check for Updates
                  </button>
                ) : null}
              </div>
            ) : null}
            <button
              disabled={installing}
              onClick={() => {
                state.about = false
              }}
              className={clsx({ primary: !available })}
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <button
          onClick={() => {
            state.error = ''
          }}
          className="toast"
        >
          {error}
          <X />
        </button>
      ) : null}
    </div>
  )
})
