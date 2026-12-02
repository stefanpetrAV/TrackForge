import { describe, expect, it } from 'vitest'
import {
  cueKey,
  cueNumberFor,
  findCueConflicts,
  normalizeCueNumber,
  orderTracksForCues,
  trackStructureIssue,
  type CueTrack,
} from './cueNumbering'

function track(name: string, timecode = '', cueTag = '', cueTags: string[] = cueTag ? [cueTag] : []): CueTrack {
  return {
    name,
    path: `objects/track/${name.toLowerCase()}.apx`,
    timecode,
    cueTag,
    cueTags,
    lengthSeconds: 300,
    secondSectionSeconds: 60,
  }
}

describe('cueNumberFor', () => {
  it('starts numeric styles from 0, 10 or 100', () => {
    const base = { step: 1, y: 0, z: 0 }
    expect([0, 1, 2].map(i => cueNumberFor(i, { ...base, style: 'from0' }))).toEqual(['0', '1', '2'])
    expect([0, 1, 2].map(i => cueNumberFor(i, { ...base, style: 'from10' }))).toEqual(['10', '11', '12'])
    expect([0, 1, 2].map(i => cueNumberFor(i, { ...base, style: 'from100' }))).toEqual(['100', '101', '102'])
  })

  it('applies the increment', () => {
    expect([0, 1, 2].map(i => cueNumberFor(i, { style: 'from10', step: 10, y: 0, z: 0 }))).toEqual(['10', '20', '30'])
    expect(cueNumberFor(1, { style: 'from0', step: 0, y: 0, z: 0 })).toBe('1')
  })

  it('uses the track position as X in X.Y.Z', () => {
    expect([0, 1].map(i => cueNumberFor(i, { style: 'xyz', step: 1, y: 0, z: 0 }))).toEqual(['1.0.0', '2.0.0'])
    expect(cueNumberFor(2, { style: 'xyz', step: 1, y: 2, z: 5 })).toBe('3.2.5')
  })
})

describe('cue number validation', () => {
  it('accepts X, X.Y and X.Y.Z only', () => {
    expect(normalizeCueNumber(' 12 ')).toBe('12')
    expect(normalizeCueNumber('1.2')).toBe('1.2')
    expect(normalizeCueNumber('1.2.3')).toBe('1.2.3')
    expect(normalizeCueNumber('1.2.3.4')).toBeNull()
    expect(normalizeCueNumber('a')).toBeNull()
    expect(normalizeCueNumber('')).toBeNull()
  })

  it('treats trailing zero levels and leading zeros as the same cue', () => {
    expect(cueKey('10')).toBe(cueKey('10.0'))
    expect(cueKey('010.0.0')).toBe('10')
    expect(cueKey('1.2')).not.toBe(cueKey('1.2.1'))
    expect(cueKey('0')).toBe('0')
  })
})

describe('orderTracksForCues', () => {
  it('orders by TC, then tracks without TC by name', () => {
    const ordered = orderTracksForCues([
      track('Zeta'),
      track('Late', '10:05:00:00'),
      track('Alpha'),
      track('Early', '9:59:00:00'),
    ])
    expect(ordered.map(item => item.name)).toEqual(['Early', 'Late', 'Alpha', 'Zeta'])
  })
})

describe('trackStructureIssue', () => {
  it('blocks tracks where 30 s is not in section 0', () => {
    expect(trackStructureIssue({ lengthSeconds: 300, secondSectionSeconds: 60 })).toBe('')
    expect(trackStructureIssue({ lengthSeconds: 300, secondSectionSeconds: null })).toBe('')
    expect(trackStructureIssue({ lengthSeconds: 300, secondSectionSeconds: 20 })).not.toBe('')
    expect(trackStructureIssue({ lengthSeconds: 300, secondSectionSeconds: 30 })).toBe('')
    expect(trackStructureIssue({ lengthSeconds: 20, secondSectionSeconds: null })).not.toBe('')
  })
})

describe('findCueConflicts', () => {
  it('flags the same number planned on two tracks', () => {
    const a = track('A')
    const b = track('B')
    const conflicts = findCueConflicts([
      { path: a.path, finalCue: '10' },
      { path: b.path, finalCue: '10.0' },
    ], [a, b])
    expect(Object.keys(conflicts).sort()).toEqual([a.path, b.path])
  })

  it('replaces the planned track tag at 30 s', () => {
    const a = track('A', '', '5')
    const b = track('B', '', '6')
    expect(findCueConflicts([
      { path: a.path, finalCue: '6' },
      { path: b.path, finalCue: '5' },
    ], [a, b])).toEqual({})
  })

  it('counts cues on tracks that are not planned and at other positions', () => {
    const a = track('A')
    const b = track('B', '', '3')
    const c = track('C', '', '', ['7'])
    const conflicts = findCueConflicts([
      { path: a.path, finalCue: '3' },
      { path: c.path, finalCue: '7' },
    ], [a, b, c])
    expect(conflicts[a.path]).toContain('B')
    expect(conflicts[c.path]).toContain('elsewhere on this track')
  })
})
