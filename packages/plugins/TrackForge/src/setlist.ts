/**
 * Setlist planning for the Setlist tab: matching a running order (Excel, CSV
 * or PDF) to Designer tracks, deciding how a setlist must be written, and the
 * transport commands sent through Designer's REST API.
 *
 * Designer's Python API can only add a track at the end of a setlist. Removing
 * or moving a track means building the setlist again (see trackforge_setlist.py).
 */
import { cleanSongName, trackSlug } from './importParser'

export interface SetlistTrackRef {
  path: string
  name: string
  uid?: string
}

export interface DesignerSetlist {
  path: string
  name: string
  uid: string
  automatic: boolean
  tracks: SetlistTrackRef[]
}

export interface DesignerTransport {
  path: string
  name: string
  uid: string
  setlistPath: string
  trackPath: string
  trackName: string
  playing: boolean | null
}

export interface SetlistState {
  ok: boolean
  error?: string
  setlists?: DesignerSetlist[]
  transports?: DesignerTransport[]
  currentSetlistPath?: string
  folder?: string
  /** Designer uid of every track by path, used to address tracks over REST. */
  trackUids?: Record<string, string>
}

export interface WriteSetlistRequest {
  /** Existing setlist path, or empty to create one named `name`. */
  path: string
  name: string
  tracks: string[]
  transports: string[]
}

export interface WriteSetlistResult {
  ok: boolean
  error?: string
  action?: 'created' | 'unchanged' | 'appended' | 'rebuilt'
  path?: string
  name?: string
  replacedPath?: string
  assigned?: string[]
}

export interface SetlistApi {
  getState: () => Promise<SetlistState>
  write: (request: WriteSetlistRequest) => Promise<WriteSetlistResult>
  assign: (request: { setlist: string; transport: string }) => Promise<{ ok: boolean; error?: string; changed?: boolean }>
  refreshTracks: () => Promise<void>
}

export type SetlistPlan = 'empty' | 'unchanged' | 'append' | 'rebuild'

/** How Designer has to change a setlist that holds `current` to hold `desired`. */
export function planSetlistWrite(current: string[], desired: string[]): SetlistPlan {
  if (!desired.length) return 'empty'
  if (current.length === desired.length && current.every((path, index) => path === desired[index])) return 'unchanged'
  if (current.length < desired.length && current.every((path, index) => path === desired[index])) return 'append'
  return 'rebuild'
}

/** Copy of `list` with the item at `from` moved to `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const result = list.slice()
  if (from < 0 || from >= result.length) return result
  const target = Math.max(0, Math.min(result.length - 1, to))
  const [item] = result.splice(from, 1)
  result.splice(target, 0, item)
  return result
}

/** Path Designer will give a new setlist named `name` in `folder`. */
export function setlistPathFor(name: string, folder = 'objects/setlist/'): string {
  const slug = trackSlug(name)
  return slug ? `${folder}${slug}.apx` : ''
}

// ---------------------------------------------------------------------------
// Running order from a document
// ---------------------------------------------------------------------------

/** One row of a running order: the cells of a spreadsheet row, or one PDF line. */
export interface OrderRow {
  /** Row number in the source (1-based), or line number for a PDF. */
  source: number
  cells: string[]
}

export interface MatchedLine {
  source: number
  text: string
  path: string
  /** How the line was matched, for the report. */
  how: 'exact' | 'contains' | 'similar' | 'manual'
}

export interface OrderMatch {
  matched: MatchedLine[]
  /** Lines that name no track, in source order (headers, notes, unknown songs). */
  unmatched: { source: number; text: string }[]
  /** Lines naming a track already matched earlier; skipped. */
  repeated: { source: number; text: string; path: string }[]
}

const leadingNumber = /^\s*(?:#\s*)?(?:\d{1,3}|[a-z]\d{1,2})\s*(?:[.):\-–]|\s)\s*/i
const clockValue = /\b\d{1,2}[:.]\d{2}(?:[:.]\d{2}){0,2}\b/g

/** Slug of a running-order cell without numbering, times and file suffixes. */
export function orderLineKey(text: string): string {
  let value = text.replace(/\s+/g, ' ').trim()
  value = value.replace(leadingNumber, '')
  value = value.replace(clockValue, ' ')
  value = cleanSongName(value)
  return trackSlug(value)
}

/** Keys to try for a cell: without numbering and times first, then as written. */
export function orderLineKeys(text: string): string[] {
  return [...new Set([orderLineKey(text), trackSlug(cleanSongName(text.replace(/\s+/g, ' ').trim()))])].filter(Boolean)
}

function bigrams(value: string): string[] {
  const compact = value.replace(/-/g, '')
  const grams: string[] = []
  for (let index = 0; index < compact.length - 1; index++) grams.push(compact.slice(index, index + 2))
  return grams
}

/** Dice similarity of two slugs, 0 to 1. */
export function similarity(a: string, b: string): number {
  const ga = bigrams(a)
  const gb = bigrams(b)
  if (!ga.length || !gb.length) return a === b ? 1 : 0
  const counts = new Map<string, number>()
  for (const gram of ga) counts.set(gram, (counts.get(gram) ?? 0) + 1)
  let shared = 0
  for (const gram of gb) {
    const left = counts.get(gram) ?? 0
    if (left > 0) {
      shared++
      counts.set(gram, left - 1)
    }
  }
  return (2 * shared) / (ga.length + gb.length)
}

interface TrackKey {
  path: string
  keys: string[]
}

function trackKeys(tracks: SetlistTrackRef[]): TrackKey[] {
  return tracks.map(track => {
    const fromPath = track.path.replace(/^.*\//, '').replace(/\.apx$/i, '')
    const keys = [...new Set([trackSlug(track.name), trackSlug(cleanSongName(track.name)), trackSlug(fromPath)])]
      .filter(Boolean)
    return { path: track.path, keys }
  })
}

const SIMILARITY_THRESHOLD = 0.85

/** Best track for one cell, or null. */
function matchCell(key: string, tracks: TrackKey[]): { path: string; how: MatchedLine['how'] } | null {
  if (!key) return null
  for (const track of tracks) {
    if (track.keys.includes(key)) return { path: track.path, how: 'exact' }
  }
  // The line holds the track name with other words around it ("1 - Intro (live)").
  let best: { path: string; length: number } | null = null
  const padded = `-${key}-`
  for (const track of tracks) {
    for (const trackKey of track.keys) {
      if (trackKey.length >= 3 && padded.includes(`-${trackKey}-`)
        && (!best || trackKey.length > best.length)) {
        best = { path: track.path, length: trackKey.length }
      }
    }
  }
  if (best) return { path: best.path, how: 'contains' }
  // Small spelling differences ("Bohemian Rapsody").
  let similar: { path: string; score: number; tie: boolean } | null = null
  for (const track of tracks) {
    for (const trackKey of track.keys) {
      const score = similarity(key, trackKey)
      if (score < SIMILARITY_THRESHOLD) continue
      if (!similar || score > similar.score) similar = { path: track.path, score, tie: false }
      else if (score === similar.score && similar.path !== track.path) similar.tie = true
    }
  }
  if (similar && !similar.tie) return { path: similar.path, how: 'similar' }
  return null
}

/**
 * Matches a running order to tracks. Each row is matched by the first cell that
 * names a track; a track named again later is reported as repeated and skipped.
 */
export function matchRunningOrder(rows: OrderRow[], tracks: SetlistTrackRef[]): OrderMatch {
  const keys = trackKeys(tracks)
  const result: OrderMatch = { matched: [], unmatched: [], repeated: [] }
  const used = new Set<string>()
  for (const row of rows) {
    const cells = row.cells.map(cell => cell.replace(/\s+/g, ' ').trim()).filter(Boolean)
    if (!cells.length) continue
    const text = cells.join(' · ')
    let found: { path: string; how: MatchedLine['how']; cell: string } | null = null
    const candidates = cells.length > 1 ? [...cells, cells.join(' ')] : cells
    const rank = { exact: 0, contains: 1, similar: 2, manual: 3 }
    for (const cell of candidates) {
      for (const key of orderLineKeys(cell)) {
        const match = matchCell(key, keys)
        if (match && (!found || rank[match.how] < rank[found.how])) found = { ...match, cell }
      }
      if (found?.how === 'exact') break
    }
    if (!found) {
      result.unmatched.push({ source: row.source, text })
    } else if (used.has(found.path)) {
      result.repeated.push({ source: row.source, text, path: found.path })
    } else {
      used.add(found.path)
      result.matched.push({ source: row.source, text: found.cell, path: found.path, how: found.how })
    }
  }
  return result
}

/** A positioned piece of PDF text (pdf.js text item). */
export interface PdfTextItem {
  page: number
  x: number
  y: number
  text: string
}

/** Groups PDF text items into lines, top to bottom, page by page. */
export function pdfItemsToRows(items: PdfTextItem[], tolerance = 3): OrderRow[] {
  const sorted = items
    .filter(item => item.text.trim())
    .slice()
    .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  const lines: { page: number; y: number; parts: PdfTextItem[] }[] = []
  for (const item of sorted) {
    const last = lines[lines.length - 1]
    if (last && last.page === item.page && Math.abs(last.y - item.y) <= tolerance) last.parts.push(item)
    else lines.push({ page: item.page, y: item.y, parts: [item] })
  }
  return lines.map((line, index) => {
    const parts = line.parts.slice().sort((a, b) => a.x - b.x)
    // Wide gaps usually separate columns (number, title, duration): keep each as a cell.
    const cells: string[] = []
    let current = ''
    let lastEnd: number | null = null
    for (const part of parts) {
      if (lastEnd !== null && part.x - lastEnd > 18 && current.trim()) {
        cells.push(current.trim())
        current = ''
      }
      current += (current && !current.endsWith(' ') && !part.text.startsWith(' ') ? ' ' : '') + part.text
      lastEnd = part.x + part.text.length * 5
    }
    if (current.trim()) cells.push(current.trim())
    // The whole line as the first candidate, then the separate columns.
    const whole = parts.map(part => part.text).join(' ').replace(/\s+/g, ' ').trim()
    return { source: index + 1, cells: cells.length > 1 ? [whole, ...cells] : [whole] }
  })
}

// ---------------------------------------------------------------------------
// Transport commands (Designer REST API)
// ---------------------------------------------------------------------------

export type TransportCommand =
  | 'play' | 'stop' | 'playsection' | 'returntostart' | 'gotonexttrack' | 'gotoprevtrack'

export interface TransportRef {
  uid?: string
  name?: string
}

function ref(item: TransportRef): TransportRef {
  return item.uid ? { uid: item.uid } : { name: item.name ?? '' }
}

/** Request body for play, stop and the other commands that only name a transport. */
export function transportBody(transport: TransportRef) {
  return { transports: [ref(transport)] }
}

/** Request body for gototrack. */
export function gotoTrackBody(transport: TransportRef, track: TransportRef, playmode = '') {
  return { transports: [{ transport: ref(transport), track: ref(track), playmode }] }
}

export async function sendTransportCommand(endpoint: string, command: TransportCommand | 'gototrack', body: unknown): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(`http://${endpoint}/api/session/transport/${command}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    let message = ''
    try {
      const parsed = JSON.parse(text)
      if (parsed?.status?.code) message = parsed.status.message || `code ${parsed.status.code}`
    } catch {
      // Not JSON; the HTTP status says enough.
    }
    if (!response.ok) throw new Error(`Designer answered HTTP ${response.status}${message ? ` · ${message}` : ''}`)
    if (message) throw new Error(message)
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('Designer did not answer the transport command in time.')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export interface ActiveTransport {
  uid: string
  name: string
  playmode: string
  currentTrack: { uid: string; name: string } | null
}

/** Live transport state from GET /api/session/transport/activetransport, or null. */
export async function fetchActiveTransports(endpoint: string): Promise<ActiveTransport[] | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const response = await fetch(`http://${endpoint}/api/session/transport/activetransport`, { signal: controller.signal })
    clearTimeout(timer)
    if (!response.ok) return null
    const body = await response.json()
    const list = Array.isArray(body?.result) ? body.result : null
    if (!list) return null
    return list.map((item: Record<string, any>) => ({
      uid: String(item.uid ?? ''),
      name: String(item.name ?? ''),
      playmode: String(item.playmode ?? ''),
      currentTrack: item.currentTrack ? { uid: String(item.currentTrack.uid ?? ''), name: String(item.currentTrack.name ?? '') } : null,
    }))
  } catch {
    return null
  }
}
