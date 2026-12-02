import * as XLSX from '@e965/xlsx'

export type SheetEventKind = 'TC' | 'CUE' | 'NOTE' | string

export interface SheetEvent {
  section: number | null
  seconds: number | null
  kind: SheetEventKind
  value: string
}

export interface SheetTrack {
  name: string
  path: string
  sectionCount: number | null
  lengthSeconds: number | null
  events: SheetEvent[]
  error?: string
}

/** Cell values of every worksheet, header row first, as written to disk. */
export type SheetSnapshot = Record<string, string[][]>

export interface CellChange {
  sheet: string
  cell: string
  written: string
  current: string
}

export const TRACKS_SHEET = 'Tracks'
export const EVENTS_SHEET = 'Events'
const LIST_SEPARATOR = ' | '

const trackHeader = ['Track', 'TC tags', 'Cues', 'Notes', 'Sections', 'Length', 'Designer path']
const eventHeader = ['Track', 'Section', 'Time in track', 'Type', 'Value']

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

function valuesOf(track: SheetTrack, kind: SheetEventKind): string {
  return track.events.filter(event => event.kind === kind).map(event => event.value).join(LIST_SEPARATOR)
}

/** Builds the worksheet contents, one row per track and one per tag or note. */
export function buildSheetSnapshot(tracks: SheetTrack[]): SheetSnapshot {
  const sorted = tracks.slice().sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    || a.path.localeCompare(b.path))

  const trackRows = sorted.map(track => [
    track.name,
    valuesOf(track, 'TC'),
    valuesOf(track, 'CUE'),
    valuesOf(track, 'NOTE'),
    track.sectionCount === null ? '' : String(track.sectionCount),
    formatTrackTime(track.lengthSeconds),
    track.path,
  ])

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

  return {
    [TRACKS_SHEET]: [trackHeader, ...trackRows],
    [EVENTS_SHEET]: [eventHeader, ...eventRows],
  }
}

export function snapshotsEqual(a: SheetSnapshot | null | undefined, b: SheetSnapshot | null | undefined): boolean {
  return Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b)
}

/** Serializes the snapshot to .xlsx bytes. Output is deterministic for equal input. */
export function writeWorkbook(snapshot: SheetSnapshot): Uint8Array {
  const workbook = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(snapshot)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows)
    const widths = rows[0]?.map((_, column) => Math.min(60, Math.max(8,
      ...rows.map(row => (row[column] ?? '').length + 2))))
    if (widths) sheet['!cols'] = widths.map(wch => ({ wch }))
    if (rows.length > 1) sheet['!autofilter'] = { ref: sheet['!ref'] ?? 'A1' }
    XLSX.utils.book_append_sheet(workbook, sheet, name)
  }
  const output = XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true })
  return new Uint8Array(output as ArrayBuffer)
}

/** Reads cell text back from an .xlsx file, for the worksheets TrackForge writes. */
export function readWorkbook(bytes: Uint8Array): SheetSnapshot {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false })
  const result: SheetSnapshot = {}
  for (const name of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true,
    })
    result[name] = rows.map(row => row.map(value => String(value ?? '')))
  }
  return result
}

/**
 * Cells that differ between what TrackForge last wrote and the file on disk:
 * the manual edits that rewriting the sheet would lose.
 */
export function diffSnapshots(written: SheetSnapshot, current: SheetSnapshot): CellChange[] {
  const changes: CellChange[] = []
  const names = new Set([...Object.keys(written), ...Object.keys(current)])
  for (const sheet of names) {
    const before = written[sheet] ?? []
    const after = current[sheet] ?? []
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
