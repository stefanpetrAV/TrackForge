/**
 * Numbering and planning for the automatic CUE tags written by the Auto cues tab.
 *
 * Disguise CUE tags follow the schema X, X.Y or X.Y.Z (for example CUE 1.2.3).
 * TrackForge writes one CUE tag per track at 30 seconds, inside section 0, so it
 * comes before the TC tag that sits at the start of the second section (60 s).
 */

/** Seconds from the start of the track where the CUE tag is written. */
export const CUE_SECONDS = 30

export type CueStyle = 'from0' | 'from10' | 'from100' | 'xyz'

export interface CueStyleOption {
  id: CueStyle
  label: string
}

export const cueStyles: CueStyleOption[] = [
  { id: 'from0', label: 'Start from 0 (0, 1, 2…)' },
  { id: 'from10', label: 'Start from 10 (10, 11, 12…)' },
  { id: 'from100', label: 'Start from 100 (100, 101, 102…)' },
  { id: 'xyz', label: 'X.Y.Z (1.0.0, 2.0.0, 3.0.0…)' },
]

export interface CueNumberingOptions {
  style: CueStyle
  /** Increment between tracks for the numeric styles. */
  step: number
  /** Fixed Y and Z levels for the X.Y.Z style; X is the track position from 1. */
  y: number
  z: number
}

const styleStart: Record<Exclude<CueStyle, 'xyz'>, number> = {
  from0: 0,
  from10: 10,
  from100: 100,
}

/** Cue number for the track at `index` (0-based) in the cue order. */
export function cueNumberFor(index: number, options: CueNumberingOptions): string {
  if (options.style === 'xyz') {
    return `${index + 1}.${Math.max(0, Math.floor(options.y))}.${Math.max(0, Math.floor(options.z))}`
  }
  const step = Math.max(1, Math.floor(options.step) || 1)
  return String(styleStart[options.style] + index * step)
}

const cuePattern = /^\d+(?:\.\d+){0,2}$/

/** Trims a cue number and checks it follows X, X.Y or X.Y.Z. */
export function normalizeCueNumber(value: string): string | null {
  const trimmed = value.trim()
  return cuePattern.test(trimmed) ? trimmed : null
}

/**
 * Key used to decide whether two cue numbers are the same cue. Leading zeros
 * and trailing zero levels do not make a cue different (10, 10.0 and 010 match).
 */
export function cueKey(value: string): string | null {
  const normalized = normalizeCueNumber(value)
  if (normalized === null) return null
  const parts = normalized.split('.').map(part => String(Number(part)))
  while (parts.length > 1 && parts[parts.length - 1] === '0') parts.pop()
  return parts.join('.')
}

export interface CueTrack {
  name: string
  path: string
  timecode: string
  /** CUE tag currently at 30 s, or empty. */
  cueTag: string
  /** All CUE tags read on this track (best effort), including the one at 30 s. */
  cueTags: string[]
  /** Track length in seconds, or null when Designer did not report it. */
  lengthSeconds: number | null
  /** Start of the second section in seconds, or null when there is none. */
  secondSectionSeconds: number | null
}

function timecodeSortKey(timecode: string): string {
  const match = timecode.match(/^(\d+):(\d{2}):(\d{2})[:.](\d{2})$/)
  if (!match) return ''
  return `${match[1].padStart(3, '0')}${match[2]}${match[3]}${match[4]}`
}

/**
 * Cue order: tracks with a TC tag first, in TC order (the show order), then the
 * others by name.
 */
export function orderTracksForCues<T extends Pick<CueTrack, 'name' | 'timecode'>>(tracks: T[]): T[] {
  return tracks.slice().sort((a, b) => {
    const ka = timecodeSortKey(a.timecode)
    const kb = timecodeSortKey(b.timecode)
    if (ka && !kb) return -1
    if (!ka && kb) return 1
    if (ka !== kb) return ka < kb ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
}

/** Why a track cannot take a CUE tag at 30 s, or an empty string. */
export function trackStructureIssue(track: Pick<CueTrack, 'lengthSeconds' | 'secondSectionSeconds'>): string {
  // A section break exactly at 30 s is fine: Designer may add one when the cue is written.
  if (track.secondSectionSeconds !== null && track.secondSectionSeconds < CUE_SECONDS - 0.001) {
    return 'Section 1 starts before 30 s, so 30 s is not in section 0.'
  }
  if (track.lengthSeconds !== null && track.lengthSeconds <= CUE_SECONDS) {
    return 'Track is shorter than 30 s.'
  }
  return ''
}

export interface CueTagResult {
  ok: boolean
  error?: string
  action?: 'created' | 'updated' | 'unchanged'
}

export interface AutoCuesApi {
  setCueTag: (request: { path: string; cue: string }) => Promise<CueTagResult>
  refreshTracks: () => Promise<void>
}

export interface PlannedCue {
  path: string
  /** Cue number that will be on the track at 30 s once changes are applied. */
  finalCue: string
}

/** CUE tags of a track other than the one at 30 s (one occurrence removed). */
export function cueTagsAwayFromThirty(track: Pick<CueTrack, 'cueTag' | 'cueTags'>): string[] {
  const others = track.cueTags.slice()
  if (track.cueTag) {
    const index = others.indexOf(track.cueTag)
    if (index >= 0) others.splice(index, 1)
  }
  return others
}

/**
 * Finds cue numbers that would not be unique. `planned` gives the cue each
 * listed track will have at 30 s; `tracks` gives every track in the project with
 * the CUE tags it already has, so tags at other positions and on tracks that are
 * not planned also count. Returns a message per conflicting planned track path.
 */
export function findCueConflicts(
  planned: PlannedCue[],
  tracks: Pick<CueTrack, 'path' | 'name' | 'cueTag' | 'cueTags'>[],
): Record<string, string> {
  const entries: { key: string; path: string; planned: boolean }[] = []
  const plannedPaths = new Set(planned.map(item => item.path))
  for (const item of planned) {
    const key = cueKey(item.finalCue)
    if (key !== null) entries.push({ key, path: item.path, planned: true })
  }
  for (const track of tracks) {
    const tags = cueTagsAwayFromThirty(track)
    if (!plannedPaths.has(track.path) && track.cueTag) tags.push(track.cueTag)
    for (const tag of tags) {
      const key = cueKey(tag)
      if (key !== null) entries.push({ key, path: track.path, planned: false })
    }
  }

  const names = new Map(tracks.map(track => [track.path, track.name]))
  const conflicts: Record<string, string> = {}
  for (const item of planned) {
    const key = cueKey(item.finalCue)
    if (key === null) continue
    const clashes = entries.filter(entry => entry.key === key && !(entry.planned && entry.path === item.path))
    if (!clashes.length) continue
    const otherPaths = [...new Set(clashes.map(entry => entry.path).filter(path => path !== item.path))]
    conflicts[item.path] = otherPaths.length
      ? `Cue ${item.finalCue} is also used by ${otherPaths.map(path => names.get(path) ?? path).join(', ')}.`
      : `Cue ${item.finalCue} is already used elsewhere on this track.`
  }
  return conflicts
}
