import * as XLSX from '@e965/xlsx'
import type { DesignerSetlist, DesignerTransport } from './setlist'

export type SheetEventKind = 'TC' | 'CUE' | 'NOTE' | string

export interface SheetEvent {
  section: number | null
  seconds: number | null
  kind: SheetEventKind
  value: string
}

/** One media key on a track layer, as read from Designer. */
export interface SheetMedia {
  layer: string
  module: string
  field: string
  enabled: boolean
  layerStart: number | null
  layerEnd: number | null
  keySeconds: number | null
  path: string
  name: string
  /** Version reported by Designer for the resource, when it has one. */
  version: string
}

export interface SheetTrack {
  name: string
  path: string
  sectionCount: number | null
  lengthSeconds: number | null
  events: SheetEvent[]
  media?: SheetMedia[]
  error?: string
}

export interface ProjectMedia {
  path: string
  version?: string
}

export interface SessionMachine {
  name: string
  hostname: string
  address: string
  role: string
  type: string
  version: string
  status: string
  path: string
  details: [string, string][]
}

export interface SessionInfo {
  designerVersion: string
  sections: { title: string; fields: [string, string][] }[]
  machines: SessionMachine[]
}

export interface SheetData {
  tracks: SheetTrack[]
  projectMedia?: ProjectMedia[]
  session?: SessionInfo
  /** Setlists and the transports using them; missing when Designer could not report them. */
  setlists?: { setlists: DesignerSetlist[]; transports: DesignerTransport[] }
}

export interface SheetContext {
  projectName: string
  projectFolder: string
  fileName: string
  designerEndpoint: string
  pluginVersion: string
  generatedAt: Date
}

export type ColumnKind = 'text' | 'number' | 'mono' | 'kind' | 'status' | 'wrap'

export interface SheetColumn {
  header: string
  width: number
  kind?: ColumnKind
}

/** A worksheet: banner rows, then one or more tables. All cells are text. */
export interface SheetModel {
  name: string
  title: string
  subtitle: string
  rows: string[][]
  /** 0-based rows that are table headers, with their column specs. */
  tables: { headerRow: number; columns: SheetColumn[]; rowCount: number }[]
  /** 0-based rows that are section titles inside the sheet. */
  sectionRows: number[]
  /** First table header row, frozen with everything above it. */
  freezeRow: number | null
}

/** Cell values of every worksheet, as written to disk. */
export type SheetSnapshot = Record<string, string[][]>

export interface CellChange {
  sheet: string
  cell: string
  written: string
  current: string
}

export const OVERVIEW_SHEET = 'Overview'
export const TRACKS_SHEET = 'Tracks'
export const MEDIA_SHEET = 'Media'
export const EVENTS_SHEET = 'Events'
export const SESSION_SHEET = 'Session'
export const SETLIST_SHEET = 'Setlists'

/** Banner rows at the top of every sheet: title, subtitle, brand line, spacer. */
export const BANNER_ROWS = 4
/** Overview cell holding the write time; ignored when deciding whether to rewrite. */
export const STAMP_CELL = { sheet: OVERVIEW_SHEET, row: BANNER_ROWS + 1, column: 2 }
const LIST_SEPARATOR = ' | '

/** "My Show.d3" or a full project path → "My Show_trackforge.xlsx". */
export function sheetFileName(projectName: string): string {
  const base = projectName
    .replace(/^.*[\\/]/, '')
    .replace(/\.d3$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim()
  return `${base || 'Project'}_trackforge.xlsx`
}

/** Seconds from the start of the track as H:MM:SS.ss. */
export function formatTrackTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return ''
  const hundredths = Math.round(seconds * 100)
  const hours = Math.floor(hundredths / 360000)
  const minutes = Math.floor(hundredths / 6000) % 60
  const secs = Math.floor(hundredths / 100) % 60
  const fraction = hundredths % 100
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${hours}:${pad(minutes)}:${pad(secs)}.${pad(fraction)}`
}

export interface MediaVersion {
  /** Folder plus file name without the version token and extension, lowercase. */
  key: string
  file: string
  version: number | null
}

/** Reads a version number from names such as "intro_v003.mov" or "intro v2.mp4". */
export function parseMediaVersion(path: string): MediaVersion {
  const normalized = path.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  const folder = normalized.slice(0, slash + 1)
  const file = normalized.slice(slash + 1)
  const stem = file.replace(/\.[^.]+$/, '')
  const match = /(^|[ _.\-])v(\d{1,5})(?=$|[ _.\-])/i.exec(stem)
  if (!match) return { key: (folder + stem).toLowerCase(), file, version: null }
  const before = stem.slice(0, match.index)
  const after = stem.slice(match.index + match[0].length)
  return { key: (folder + before + after).toLowerCase(), file, version: Number(match[2]) }
}

function versionLabel(designerVersion: string, parsed: MediaVersion): string {
  if (designerVersion) return designerVersion
  return parsed.version === null ? '' : `v${String(parsed.version).padStart(3, '0')}`
}

/** Highest version per media name among the project files and the timeline media. */
export function latestVersions(paths: string[]): Map<string, number> {
  const latest = new Map<string, number>()
  for (const path of paths) {
    const parsed = parseMediaVersion(path)
    if (parsed.version === null) continue
    latest.set(parsed.key, Math.max(latest.get(parsed.key) ?? 0, parsed.version))
  }
  return latest
}

function valuesOf(track: SheetTrack, kind: SheetEventKind): string {
  return track.events.filter(event => event.kind === kind).map(event => event.value).join(LIST_SEPARATOR)
}

function sortTracks(tracks: SheetTrack[]): SheetTrack[] {
  return tracks.slice().sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    || a.path.localeCompare(b.path))
}

function banner(title: string, subtitle: string, width: number): string[][] {
  const pad = (row: string[]) => [...row, ...Array(Math.max(0, width - row.length)).fill('')]
  return [
    pad(['', title]),
    pad(['', subtitle]),
    pad(['', 'disguise designer  ·  TrackForge']),
    pad([]),
  ]
}

function table(columns: SheetColumn[], rows: string[][]): string[][] {
  return [columns.map(column => column.header), ...rows]
}

function mediaRows(sorted: SheetTrack[], latest: Map<string, number>) {
  const rows: string[][] = []
  let outdated = 0
  for (const track of sorted) {
    for (const media of track.media ?? []) {
      const parsed = parseMediaVersion(media.path)
      const newest = latest.get(parsed.key)
      let status = ''
      if (parsed.version !== null && newest !== undefined) {
        if (newest > parsed.version) {
          status = `Newer version v${String(newest).padStart(3, '0')} available`
          outdated++
        } else {
          status = 'Latest version'
        }
      }
      rows.push([
        track.name,
        media.layer,
        media.module,
        parsed.file || media.name,
        versionLabel(media.version, parsed),
        status,
        formatTrackTime(media.keySeconds ?? media.layerStart),
        formatTrackTime(media.layerStart),
        formatTrackTime(media.layerEnd),
        media.enabled ? '' : 'Disabled',
        media.path,
      ])
    }
  }
  return { rows, outdated }
}

/** Builds every worksheet of the project spreadsheet. */
export function buildSheetModels(data: SheetData, context: SheetContext): SheetModel[] {
  const sorted = sortTracks(data.tracks)
  const timelinePaths = sorted.flatMap(track => (track.media ?? []).map(media => media.path))
  const latest = latestVersions([...(data.projectMedia ?? []).map(media => media.path), ...timelinePaths])
  const project = context.projectName || 'Project'

  const trackColumns: SheetColumn[] = [
    { header: 'Track', width: 30 },
    { header: 'TC tags', width: 26, kind: 'mono' },
    { header: 'Cues', width: 14, kind: 'mono' },
    { header: 'Notes', width: 40, kind: 'wrap' },
    { header: 'Media', width: 8, kind: 'number' },
    { header: 'Sections', width: 10, kind: 'number' },
    { header: 'Length', width: 13, kind: 'mono' },
    { header: 'Designer path', width: 36 },
  ]
  const trackRows = sorted.map(track => [
    track.name,
    valuesOf(track, 'TC'),
    valuesOf(track, 'CUE'),
    valuesOf(track, 'NOTE'),
    String(new Set((track.media ?? []).map(media => media.path)).size),
    track.sectionCount === null ? '' : String(track.sectionCount),
    formatTrackTime(track.lengthSeconds),
    track.path,
  ])

  const mediaColumns: SheetColumn[] = [
    { header: 'Track', width: 26 },
    { header: 'Layer', width: 22 },
    { header: 'Layer type', width: 16 },
    { header: 'Media file', width: 34 },
    { header: 'Version in timeline', width: 18, kind: 'mono' },
    { header: 'Version status', width: 28, kind: 'status' },
    { header: 'Key time', width: 12, kind: 'mono' },
    { header: 'Layer start', width: 12, kind: 'mono' },
    { header: 'Layer end', width: 12, kind: 'mono' },
    { header: 'Layer state', width: 12 },
    { header: 'Designer path', width: 44 },
  ]
  const media = mediaRows(sorted, latest)

  const eventColumns: SheetColumn[] = [
    { header: 'Track', width: 30 },
    { header: 'Section', width: 10, kind: 'number' },
    { header: 'Time in track', width: 14, kind: 'mono' },
    { header: 'Type', width: 9, kind: 'kind' },
    { header: 'Value', width: 44, kind: 'wrap' },
  ]
  const eventRows: string[][] = []
  for (const track of sorted) {
    for (const event of track.events) {
      eventRows.push([
        track.name,
        event.section === null ? '' : String(event.section),
        formatTrackTime(event.seconds),
        event.kind,
        event.value,
      ])
    }
  }

  const count = (kind: string) => sorted.reduce((sum, track) => sum + track.events.filter(e => e.kind === kind).length, 0)
  const session = data.session ?? { designerVersion: '', sections: [], machines: [] }

  // Setlists
  const setlistData = data.setlists ?? { setlists: [], transports: [] }
  const byPath = new Map(data.tracks.map(track => [track.path, track]))
  const setlistColumns: SheetColumn[] = [
    { header: 'Setlist', width: 24 },
    { header: '#', width: 6, kind: 'number' },
    { header: 'Track', width: 30 },
    { header: 'TC tags', width: 22, kind: 'mono' },
    { header: 'Cues', width: 12, kind: 'mono' },
    { header: 'Length', width: 13, kind: 'mono' },
    { header: 'Used by transport', width: 24 },
    { header: 'Designer path', width: 36 },
  ]
  const setlistRows: string[][] = []
  const sortedSetlists = setlistData.setlists.slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  for (const setlist of sortedSetlists) {
    const usedBy = setlistData.transports.filter(item => item.setlistPath === setlist.path).map(item => item.name).join(LIST_SEPARATOR)
    const name = setlist.automatic ? `${setlist.name} (automatic)` : setlist.name
    if (!setlist.tracks.length) setlistRows.push([name, '', 'No tracks', '', '', '', usedBy, setlist.path])
    setlist.tracks.forEach((ref, index) => {
      const track = byPath.get(ref.path)
      setlistRows.push([
        name,
        String(index + 1),
        track?.name ?? ref.name,
        track ? valuesOf(track, 'TC') : '',
        track ? valuesOf(track, 'CUE') : '',
        formatTrackTime(track?.lengthSeconds),
        usedBy,
        ref.path,
      ])
    })
  }

  // Overview
  const overviewColumns: SheetColumn[] = [
    { header: '', width: 12 },
    { header: '', width: 34 },
    { header: '', width: 46 },
  ]
  const overviewRows = [
    ...banner(project, 'Project spreadsheet', 3),
    ['', 'Project', project],
    ['', 'Last update', context.generatedAt.toLocaleString()],
    ['', 'Designer project folder', context.projectFolder],
    ['', 'Sheet file', context.fileName],
    ['', 'Designer version', session.designerVersion],
    [],
    ['', 'Summary', ''],
    ['', 'Tracks', String(sorted.length)],
    ['', 'Tracks with a TC tag', String(sorted.filter(track => valuesOf(track, 'TC')).length)],
    ['', 'TC tags', String(count('TC'))],
    ['', 'Cues', String(count('CUE'))],
    ['', 'Notes', String(count('NOTE'))],
    ['', 'Media keys in the timeline', String(media.rows.length)],
    ['', 'Media with a newer version available', String(media.outdated)],
    ['', 'Machines in the d3 network', String(session.machines.length)],
    ['', 'Setlists', String(setlistData.setlists.length)],
    [],
    ['', 'Worksheets', ''],
    ['', TRACKS_SHEET, 'One row per track: TC tags, cues, notes, sections, length.'],
    ['', MEDIA_SHEET, 'Media on each track layer, with the version used in the timeline.'],
    ['', EVENTS_SHEET, 'Every TC tag, cue and note with its time in the track.'],
    ['', SETLIST_SHEET, 'Every setlist in running order, and the transports that use it.'],
    ['', SESSION_SHEET, 'Designer session and the machines in the d3 network.'],
    [],
    ['', 'Generated by TrackForge', `v${context.pluginVersion} · Designer ${context.designerEndpoint}`],
  ].map(row => [...row, ...Array(Math.max(0, 3 - row.length)).fill('')])

  // Session
  const machineColumns: SheetColumn[] = [
    { header: 'Machine', width: 22 },
    { header: 'Hostname', width: 20 },
    { header: 'IP address', width: 16, kind: 'mono' },
    { header: 'Role', width: 14 },
    { header: 'Type', width: 16 },
    { header: 'Software version', width: 18, kind: 'mono' },
    { header: 'Status', width: 14 },
    { header: 'Designer path', width: 32 },
  ]
  const sessionWidth = machineColumns.length
  const pad = (row: string[]) => [...row, ...Array(Math.max(0, sessionWidth - row.length)).fill('')]
  const sessionRows: string[][] = [...banner(project, 'Session and d3 network', sessionWidth)]
  const sessionTables: SheetModel['tables'] = []
  const sessionSections: number[] = []
  sessionSections.push(sessionRows.length)
  sessionRows.push(pad([`Machines in the d3 network (${session.machines.length})`]))
  sessionTables.push({ headerRow: sessionRows.length, columns: machineColumns, rowCount: session.machines.length })
  sessionRows.push(...table(machineColumns, session.machines.map(machine => [
    machine.name, machine.hostname, machine.address, machine.role, machine.type, machine.version, machine.status, machine.path,
  ])))
  if (!session.machines.length) sessionRows.push(pad(['No machines reported by Designer.']))
  const fieldColumns: SheetColumn[] = [{ header: 'Property', width: 22 }, { header: 'Value', width: 20 }]
  const detailSections = [
    ...session.sections,
    ...session.machines.filter(machine => machine.details.length)
      .map(machine => ({ title: `Machine ${machine.name || machine.path}`, fields: machine.details })),
  ]
  for (const section of detailSections) {
    sessionRows.push(pad([]))
    sessionSections.push(sessionRows.length)
    sessionRows.push(pad([section.title]))
    sessionTables.push({ headerRow: sessionRows.length, columns: fieldColumns, rowCount: section.fields.length })
    sessionRows.push(pad(['Property', 'Value']))
    for (const [key, value] of section.fields) sessionRows.push(pad([key, value]))
  }

  const dataSheet = (name: string, subtitle: string, columns: SheetColumn[], rows: string[][]): SheetModel => ({
    name,
    title: project,
    subtitle,
    rows: [...banner(project, subtitle, columns.length), ...table(columns, rows)],
    tables: [{ headerRow: BANNER_ROWS, columns, rowCount: rows.length }],
    sectionRows: [],
    freezeRow: BANNER_ROWS,
  })

  return [
    {
      name: OVERVIEW_SHEET,
      title: project,
      subtitle: 'Project spreadsheet',
      rows: overviewRows,
      tables: [{ headerRow: -1, columns: overviewColumns, rowCount: 0 }],
      sectionRows: [BANNER_ROWS + 6, BANNER_ROWS + 17],
      freezeRow: null,
    },
    dataSheet(TRACKS_SHEET, `Tracks · ${sorted.length}`, trackColumns, trackRows),
    dataSheet(MEDIA_SHEET, `Media in the timeline · ${media.rows.length}`, mediaColumns, media.rows),
    dataSheet(EVENTS_SHEET, `TC tags, cues and notes · ${eventRows.length}`, eventColumns, eventRows),
    dataSheet(SETLIST_SHEET, `Setlists · ${sortedSetlists.length}`, setlistColumns, setlistRows),
    {
      name: SESSION_SHEET,
      title: project,
      subtitle: 'Session and d3 network',
      rows: sessionRows,
      tables: sessionTables,
      sectionRows: sessionSections,
      freezeRow: null,
    },
  ]
}

export function snapshotOf(models: SheetModel[]): SheetSnapshot {
  return Object.fromEntries(models.map(model => [model.name, model.rows]))
}

/**
 * True when two snapshots hold the same project data. The write time on the
 * Overview and the Session sheet (live machine status) do not count, so they
 * alone never cause a rewrite.
 */
export function snapshotsEqual(a: SheetSnapshot | null | undefined, b: SheetSnapshot | null | undefined): boolean {
  if (!a || !b) return false
  const key = (snapshot: SheetSnapshot) => JSON.stringify(Object.entries(snapshot)
    .filter(([name]) => name !== SESSION_SHEET)
    .map(([name, rows]) => [name, rows.map((row, index) =>
      name === STAMP_CELL.sheet && index === STAMP_CELL.row
        ? row.map((cell, column) => (column === STAMP_CELL.column ? '' : cell))
        : row)]))
  return key(a) === key(b)
}

/** Reads cell text back from an .xlsx file. */
export function readWorkbook(bytes: Uint8Array): SheetSnapshot {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false })
  const result: SheetSnapshot = {}
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    // Read from A1 even if the first rows or columns are empty.
    const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null
    if (range) sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: range.e })
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true,
    })
    result[name] = rows.map(row => row.map(value => String(value ?? '')))
  }
  return result
}

function trimRow(row: string[]): string[] {
  let end = row.length
  while (end > 0 && row[end - 1] === '') end--
  return row.slice(0, end)
}

/**
 * Cells that differ between what TrackForge last wrote and the file on disk:
 * the manual edits that rewriting the sheet would lose.
 */
export function diffSnapshots(written: SheetSnapshot, current: SheetSnapshot): CellChange[] {
  const changes: CellChange[] = []
  const names = new Set([...Object.keys(written), ...Object.keys(current)])
  for (const sheet of names) {
    const before = (written[sheet] ?? []).map(trimRow)
    const after = (current[sheet] ?? []).map(trimRow)
    const rowCount = Math.max(before.length, after.length)
    for (let row = 0; row < rowCount; row++) {
      const columnCount = Math.max(before[row]?.length ?? 0, after[row]?.length ?? 0)
      for (let column = 0; column < columnCount; column++) {
        const a = before[row]?.[column] ?? ''
        const b = after[row]?.[column] ?? ''
        if (a !== b) {
          changes.push({ sheet, cell: XLSX.utils.encode_cell({ r: row, c: column }), written: a, current: b })
        }
      }
    }
  }
  return changes
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
