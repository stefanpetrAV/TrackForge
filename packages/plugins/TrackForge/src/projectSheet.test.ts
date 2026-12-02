import { describe, expect, it } from 'vitest'
import * as XLSX from '@e965/xlsx'
import {
  base64ToBytes,
  buildSheetSnapshot,
  bytesToBase64,
  diffSnapshots,
  formatTrackTime,
  readWorkbook,
  sheetFileName,
  snapshotsEqual,
  writeWorkbook,
  type SheetTrack,
} from './projectSheet'

const tracks: SheetTrack[] = [
  {
    name: 'Song 10',
    path: 'objects/track/song-10.apx',
    sectionCount: 3,
    lengthSeconds: 245.5,
    events: [
      { section: 0, seconds: 30, kind: 'CUE', value: '10' },
      { section: 1, seconds: 60, kind: 'TC', value: '01:00:00:00' },
      { section: 1, seconds: 60, kind: 'NOTE', value: 'Start on downbeat' },
      { section: 2, seconds: 120, kind: 'TC', value: '01:01:00:00' },
    ],
  },
  {
    name: 'Manual track',
    path: 'objects/track/manual.apx',
    sectionCount: 1,
    lengthSeconds: null,
    events: [],
  },
  {
    name: 'Song 2',
    path: 'objects/track/song-2.apx',
    sectionCount: 2,
    lengthSeconds: 61,
    events: [{ section: 1, seconds: 60, kind: 'TC', value: '00:10:00:00' }],
  },
]

describe('project spreadsheet', () => {
  it('names the file after the Designer project', () => {
    expect(sheetFileName('My Show')).toBe('My Show_trackforge.xlsx')
    expect(sheetFileName('C:\\d3 Projects\\Tour 2026\\Tour 2026.d3')).toBe('Tour 2026_trackforge.xlsx')
    expect(sheetFileName('a:b')).toBe('a_b_trackforge.xlsx')
    expect(sheetFileName('')).toBe('Project_trackforge.xlsx')
  })

  it('formats time inside the track', () => {
    expect(formatTrackTime(30)).toBe('0:00:30.00')
    expect(formatTrackTime(3725.456)).toBe('1:02:05.46')
    expect(formatTrackTime(null)).toBe('')
  })

  it('lists every track with all TC tags, cues and notes', () => {
    const snapshot = buildSheetSnapshot(tracks)
    expect(snapshot.Tracks.map(row => row[0])).toEqual(['Track', 'Manual track', 'Song 2', 'Song 10'])
    expect(snapshot.Tracks[3]).toEqual([
      'Song 10',
      '01:00:00:00 | 01:01:00:00',
      '10',
      'Start on downbeat',
      '3',
      '0:04:05.50',
      'objects/track/song-10.apx',
    ])
    expect(snapshot.Tracks[1].slice(1, 6)).toEqual(['', '', '', '1', ''])
    expect(snapshot.Events.slice(1).map(row => `${row[0]}/${row[3]}/${row[4]}`)).toEqual([
      'Song 2/TC/00:10:00:00',
      'Song 10/CUE/10',
      'Song 10/TC/01:00:00:00',
      'Song 10/NOTE/Start on downbeat',
      'Song 10/TC/01:01:00:00',
    ])
  })

  it('round-trips through xlsx and produces identical bytes for identical data', () => {
    const snapshot = buildSheetSnapshot(tracks)
    const bytes = writeWorkbook(snapshot)
    expect(snapshotsEqual(readWorkbook(bytes), snapshot)).toBe(true)
    expect(bytesToBase64(writeWorkbook(buildSheetSnapshot(tracks)))).toBe(bytesToBase64(bytes))
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes))
  })

  it('reports the cells edited by hand', () => {
    const snapshot = buildSheetSnapshot(tracks)
    const workbook = XLSX.read(writeWorkbook(snapshot), { type: 'array' })
    workbook.Sheets.Tracks.D4 = { t: 's', v: 'Changed note' }
    XLSX.utils.sheet_add_aoa(workbook.Sheets.Events, [['extra']], { origin: 'A7' })
    const edited = new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)

    expect(diffSnapshots(snapshot, readWorkbook(edited))).toEqual([
      { sheet: 'Tracks', cell: 'D4', written: 'Start on downbeat', current: 'Changed note' },
      { sheet: 'Events', cell: 'A7', written: '', current: 'extra' },
    ])
    expect(diffSnapshots(snapshot, readWorkbook(writeWorkbook(snapshot)))).toEqual([])
  })
})
