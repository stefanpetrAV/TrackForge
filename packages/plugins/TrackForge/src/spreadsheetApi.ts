import type { SheetTrack } from './projectSheet'

export interface ProjectInfo {
  name: string
  folder: string
  /** Suggested sheet folder: D:\ when that drive exists, else the project folder. */
  defaultFolder?: string
}

export interface FolderChoice {
  ok: boolean
  cancelled?: boolean
  folder?: string
  error?: string
}

export interface SheetWriteRequest {
  folder: string
  filename: string
  /** Base64 .xlsx content. */
  data: string
  /** Fingerprint TrackForge got from its last write of this file. */
  expected: string
  force: boolean
}

export interface SheetWriteResult {
  ok: boolean
  kind?: 'modified' | 'write'
  error?: string
  detail?: string
  path?: string
  created?: boolean
  unchanged?: boolean
  fingerprint?: string
  /** modified: false when the file was not written by TrackForge before. */
  known?: boolean
  /** modified: base64 of the file currently on disk. */
  current?: string
}

export interface SpreadsheetApi {
  getProjectInfo: () => Promise<ProjectInfo>
  getSheetData: () => Promise<SheetTrack[]>
  writeSheet: (request: SheetWriteRequest) => Promise<SheetWriteResult>
  /** Opens the Windows folder dialog on the Designer computer. */
  chooseFolder: (initial: string) => Promise<FolderChoice>
}

/** Splits a Designer project path ("…\Show\Show.d3" or a folder) into name and folder. */
export function projectFromPath(path: string): ProjectInfo | null {
  const trimmed = path.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return null
  const parts = trimmed.split(/[\\/]/)
  const last = parts[parts.length - 1]
  if (/\.d3$/i.test(last)) {
    return { name: last.replace(/\.d3$/i, ''), folder: trimmed.slice(0, Math.max(0, trimmed.length - last.length - 1)) }
  }
  return { name: last, folder: trimmed }
}

const absolutePath = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/

/**
 * Asks Designer's REST API for the open project. Returns null when the
 * endpoint is not available, so the Python fallback can be used.
 */
export async function fetchProjectFromDesigner(endpoint: string): Promise<ProjectInfo | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const response = await fetch(`http://${endpoint}/api/session/status/project`, { signal: controller.signal })
    clearTimeout(timer)
    if (!response.ok) return null
    const body = await response.json()
    const path = body?.result?.projectPath ?? body?.projectPath ?? ''
    if (typeof path !== 'string') return null
    const info = projectFromPath(path)
    if (!info) return null
    // A relative path names the project but not where it is on disk.
    if (!absolutePath.test(info.folder)) info.folder = ''
    return info
  } catch {
    return null
  }
}
