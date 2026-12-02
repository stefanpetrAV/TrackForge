import { describe, expect, it } from 'vitest'
import * as XLSX from '@e965/xlsx'
import {
  BANNER_ROWS,
  base64ToBytes,
  buildSheetModels,
  bytesToBase64,
  diffSnapshots,
  formatTrackTime,
  latestVersions,
  parseMediaVersion,
  readWorkbook,
  sheetFileName,
  snapshotOf,
  snapshotsEqual,
  type SheetContext,
  type SheetData,
} from './projectSheet'
import { writeStyledWorkbook } from './sheetWorkbook'

const data: SheetData = {
  tracks: [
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
      media: [
        {
          layer: 'Screens', module: 'VideoModule', field: 'video', enabled: true,
          layerStart: 60, layerEnd: 245, keySeconds: 60,
          path: 'objects/videofile/song10/intro_v002.mov', name: 'intro_v002', version: '',
        },
      ],
    },
    { name: 'Manual track', path: 'objects/track/manual.apx', sectionCount: 1, lengthSeconds: null, events: [] },
    {
      name: 'Song 2',
      path: 'objects/track/song-2.apx',
      sectionCount: 2,
      lengthSeconds: 61,
      events: [{ section: 1, seconds: 60, kind: 'TC', value: '00:10:00:00' }],
      media: [
        {
          layer: 'LED', module: 'VideoModule', field: 'video', enabled: false,
          layerStart: 0, layerEnd: 61, keySeconds: null,
          path: 'objects/videofile/song2.mp4', name: 'song2', version: '',
        },
      ],
    },
  ],
  projectMedia: [
    { path: 'objects/videofile/song10/intro_v002.mov' },
    { path: 'objects/videofile/song10/intro_v003.mov' },
    { path: 'objects/videofile/song2.mp4' },
  ],
  session: {
    designerVersion: 'r30.4',
    sections: [{ title: 'd3 network', fields: [['sessionName', 'Tour']] }],
    machines: [{
      name: 'director', hostname: 'D3-DIR', address: '10.0.0.10', role: 'Director', type: 'vx 4',
      version: 'r30.4', status: 'online', path: 'objects/machine/director.apx', details: [['fps', '25']],
    }],
  },
}

const context: SheetContext = {
  projectName: 'My Show',
  projectFolder: 'D:\\Shows\\My Show',
  fileName: 'My Show_trackforge.xlsx',
  designerEndpoint: 'localhost:80',
  pluginVersion: '0.4.0',
  generatedAt: new Date(2026, 11, 2, 16, 0, 0),
}

describe('project spreadsheet', () => {
  it('lists each setlist in running order with its transport', () => {
    const withSetlists: SheetData = {
      ...data,
      setlists: {
        setlists: [{
          path: 'objects/setlist/tour.apx', name: 'Tour', uid: '1', automatic: false,
          tracks: [
            { path: 'objects/track/song-2.apx', name: 'Song 2' },
            { path: 'objects/track/song-10.apx', name: 'Song 10' },
          ],
        }],
        transports: [{
          path: 'objects/transportmanager/default.apx', name: 'default', uid: '2',
          setlistPath: 'objects/setlist/tour.apx', trackPath: '', trackName: '', playing: null,
        }],
      },
    }
    const rows = snapshotOf(buildSheetModels(withSetlists, context)).Setlists.slice(BANNER_ROWS + 1)
    expect(rows.map(row => [row[0], row[1], row[2], row[3], row[6]])).toEqual([
      ['Tour', '1', 'Song 2', '00:10:00:00', 'default'],
      ['Tour', '2', 'Song 10', '01:00:00:00 | 01:01:00:00', 'default'],
    ])
  })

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

  it('reads media versions from file names', () => {
    expect(parseMediaVersion('objects/videofile/a/intro_v003.mov')).toEqual({
      key: 'objects/videofile/a/intro', file: 'intro_v003.mov', version: 3,
    })
    expect(parseMediaVersion('objects/videofile/Intro V12 final.mp4').version).toBe(12)
    expect(parseMediaVersion('objects/videofile/movie.mp4').version).toBeNull()
    expect(parseMediaVersion('objects/videofile/review.mp4').version).toBeNull()
    expect(latestVersions(['x/a_v1.mov', 'x/a_v4.mov', 'x/b_v2.mov']).get('x/a')).toBe(4)
  })

  it('lists every track with all TC tags, cues, notes and media count', () => {
    const tracks = snapshotOf(buildSheetModels(data, context)).Tracks
    expect(tracks[0][1]).toBe('My Show')
    expect(tracks.slice(BANNER_ROWS + 1).map(row => row[0])).toEqual(['Manual track', 'Song 2', 'Song 10'])
    expect(tracks[BANNER_ROWS + 3]).toEqual([
      'Song 10', '01:00:00:00 | 01:01:00:00', '10', 'Start on downbeat', '1', '3', '0:04:05.50',
      'objects/track/song-10.apx',
    ])
  })

  it('lists media with the version in the timeline and flags newer versions', () => {
    const media = snapshotOf(buildSheetModels(data, context)).Media.slice(BANNER_ROWS)
    expect(media[0].slice(0, 6)).toEqual(['Track', 'Layer', 'Layer type', 'Media file', 'Version in timeline', 'Version status'])
    expect(media[1].slice(0, 7)).toEqual(['Song 2', 'LED', 'VideoModule', 'song2.mp4', '', '', '0:00:00.00'])
    expect(media[1][9]).toBe('Disabled')
    expect(media[2].slice(3, 6)).toEqual(['intro_v002.mov', 'v002', 'Newer version v003 available'])
  })

  it('summarises the project and the session', () => {
    const snapshot = snapshotOf(buildSheetModels(data, context))
    const overview = Object.fromEntries(snapshot.Overview.map(row => [row[1], row[2]]))
    expect(overview['Designer version']).toBe('r30.4')
    expect(overview['Media with a newer version available']).toBe('1')
    expect(overview['Machines in the d3 network']).toBe('1')
    const session = snapshot.Session.map(row => row.join('|'))
    expect(session).toContain('director|D3-DIR|10.0.0.10|Director|vx 4|r30.4|online|objects/machine/director.apx')
    expect(session).toContain('fps|25||||||')
  })

  it('ignores the write time and live session values when comparing', () => {
    const a = snapshotOf(buildSheetModels(data, context))
    const later = { ...context, generatedAt: new Date(2026, 11, 3) }
    const live = { ...data, session: { ...data.session!, sections: [{ title: 'd3 network', fields: [['uptime', '42']] as [string, string][] }] } }
    expect(snapshotsEqual(a, snapshotOf(buildSheetModels(live, later)))).toBe(true)
    const changed = { ...data, tracks: data.tracks.slice(1) }
    expect(snapshotsEqual(a, snapshotOf(buildSheetModels(changed, context)))).toBe(false)
  })

  it('writes a styled workbook that reads back to the same cells', async () => {
    const models = buildSheetModels(data, context)
    const bytes = await writeStyledWorkbook(models)
    const read = readWorkbook(bytes)
    expect(Object.keys(read)).toEqual(['Overview', 'Tracks', 'Media', 'Events', 'Setlists', 'Session'])
    expect(diffSnapshots(snapshotOf(models), read)).toEqual([])
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes))
  })

  it('reports the cells edited by hand', async () => {
    const models = buildSheetModels(data, context)
    const snapshot = snapshotOf(models)
    const workbook = XLSX.read(await writeStyledWorkbook(models), { type: 'array' })
    const row = BANNER_ROWS + 4
    workbook.Sheets.Tracks[`D${row}`] = { t: 's', v: 'Changed note' }
    XLSX.utils.sheet_add_aoa(workbook.Sheets.Events, [['extra']], { origin: 'A20' })
    const edited = new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)

    expect(diffSnapshots(snapshot, readWorkbook(edited))).toEqual([
      { sheet: 'Tracks', cell: `D${row}`, written: 'Start on downbeat', current: 'Changed note' },
      { sheet: 'Events', cell: 'A20', written: '', current: 'extra' },
    ])
  })
})
