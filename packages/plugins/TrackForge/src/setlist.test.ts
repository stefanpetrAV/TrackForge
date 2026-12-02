import { describe, expect, it } from 'vitest'
import {
  gotoTrackBody,
  matchRunningOrder,
  moveItem,
  orderLineKey,
  pdfItemsToRows,
  planSetlistWrite,
  setlistPathFor,
  similarity,
  transportBody,
  type OrderRow,
} from './setlist'

const tracks = [
  { name: 'Intro', path: 'objects/track/intro.apx' },
  { name: 'Bohemian Rhapsody', path: 'objects/track/bohemian-rhapsody.apx' },
  { name: 'Love', path: 'objects/track/love.apx' },
  { name: 'Love Me Tender', path: 'objects/track/love-me-tender.apx' },
  { name: '99 Luftballons', path: 'objects/track/99-luftballons.apx' },
  { name: 'Outro', path: 'objects/track/outro.apx' },
]

const rows = (...lines: (string | string[])[]): OrderRow[] =>
  lines.map((line, index) => ({ source: index + 1, cells: Array.isArray(line) ? line : [line] }))

describe('planSetlistWrite', () => {
  it('tells apart unchanged, append and rebuild', () => {
    expect(planSetlistWrite(['a', 'b'], ['a', 'b'])).toBe('unchanged')
    expect(planSetlistWrite(['a'], ['a', 'b'])).toBe('append')
    expect(planSetlistWrite([], ['a'])).toBe('append')
    expect(planSetlistWrite(['a', 'b'], ['b', 'a'])).toBe('rebuild')
    expect(planSetlistWrite(['a', 'b'], ['a'])).toBe('rebuild')
    expect(planSetlistWrite(['a'], [])).toBe('empty')
  })
})

describe('moveItem', () => {
  it('moves an item and clamps the target', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b'])
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
  })
})

it('builds the setlist path from the name', () => {
  expect(setlistPathFor('Tour 2027 – Milano')).toBe('objects/setlist/tour-2027-milano.apx')
  expect(setlistPathFor('  ')).toBe('')
})

describe('orderLineKey', () => {
  it('drops numbering and durations', () => {
    expect(orderLineKey('1. Intro')).toBe('intro')
    expect(orderLineKey('#02 - Bohemian Rhapsody  5:55')).toBe('bohemian-rhapsody')
    expect(orderLineKey('A3) Outro 00:01:00:00')).toBe('outro')
  })
})

describe('matchRunningOrder', () => {
  it('follows the document order, without timecodes', () => {
    const result = matchRunningOrder(rows('SCALETTA TOUR', '1. Outro', '2. Intro', '3 - Bohemian Rhapsody (3:45)'), tracks)
    expect(result.matched.map(line => line.path)).toEqual([
      'objects/track/outro.apx',
      'objects/track/intro.apx',
      'objects/track/bohemian-rhapsody.apx',
    ])
    expect(result.unmatched.map(line => line.text)).toEqual(['SCALETTA TOUR'])
  })

  it('prefers the longest name contained in a line', () => {
    const result = matchRunningOrder(rows('Love Me Tender (acoustic)', 'Love'), tracks)
    expect(result.matched.map(line => [line.path, line.how])).toEqual([
      ['objects/track/love-me-tender.apx', 'contains'],
      ['objects/track/love.apx', 'exact'],
    ])
  })

  it('keeps a number that is part of the title', () => {
    const result = matchRunningOrder(rows('99 Luftballons'), tracks)
    expect(result.matched[0]).toMatchObject({ path: 'objects/track/99-luftballons.apx', how: 'exact' })
  })

  it('accepts small spelling differences', () => {
    const result = matchRunningOrder(rows('Bohemian Rapsody'), tracks)
    expect(result.matched[0]).toMatchObject({ path: 'objects/track/bohemian-rhapsody.apx', how: 'similar' })
  })

  it('reads spreadsheet rows by any cell and reports repeats', () => {
    const result = matchRunningOrder(rows(['N.', 'Titolo', 'Durata'], ['1', 'Intro', '1:30'], ['2', 'Outro', ''], ['3', 'intro', '']), tracks)
    expect(result.matched.map(line => line.path)).toEqual(['objects/track/intro.apx', 'objects/track/outro.apx'])
    expect(result.repeated.map(line => line.source)).toEqual([4])
    expect(result.unmatched.map(line => line.source)).toEqual([1])
  })
})

it('similarity is 1 for equal slugs and low for different ones', () => {
  expect(similarity('intro', 'intro')).toBe(1)
  expect(similarity('intro', 'outro')).toBeLessThan(0.85)
})

describe('pdfItemsToRows', () => {
  it('groups text into lines from the top of each page', () => {
    const result = pdfItemsToRows([
      { page: 1, x: 300, y: 700, text: '3:45' },
      { page: 1, x: 50, y: 700, text: '1.' },
      { page: 1, x: 80, y: 701, text: 'Intro' },
      { page: 1, x: 50, y: 680, text: '2. Outro' },
      { page: 2, x: 50, y: 750, text: 'Love' },
    ])
    expect(result.map(row => row.cells[0])).toEqual(['1. Intro 3:45', '2. Outro', 'Love'])
    expect(matchRunningOrder(result, tracks).matched.map(line => line.path)).toEqual([
      'objects/track/intro.apx',
      'objects/track/outro.apx',
      'objects/track/love.apx',
    ])
  })
})

it('addresses transports and tracks by uid when known', () => {
  expect(transportBody({ uid: '12', name: 'tm' })).toEqual({ transports: [{ uid: '12' }] })
  expect(gotoTrackBody({ name: 'tm' }, { uid: '7', name: 'Intro' })).toEqual({
    transports: [{ transport: { name: 'tm' }, track: { uid: '7' }, playmode: '' }],
  })
})
