<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  CUE_SECONDS,
  cueKey,
  cueNumberFor,
  cueStyles,
  findCueConflicts,
  normalizeCueNumber,
  orderTracksForCues,
  trackStructureIssue,
  type AutoCuesApi,
  type CueStyle,
  type CueTrack,
} from './cueNumbering'

const props = defineProps<{
  designerConnected: boolean
  tracks: CueTrack[]
  api: AutoCuesApi
}>()

const storageKey = 'trackforge.autoCues'

function loadSettings(): { style: CueStyle; step: number; y: number; z: number } {
  const defaults = { style: 'from0' as CueStyle, step: 1, y: 0, z: 0 }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}')
    const merged = { ...defaults, ...saved }
    if (!cueStyles.some(option => option.id === merged.style)) merged.style = defaults.style
    return merged
  } catch {
    return defaults
  }
}

const settings = reactive(loadSettings())
watch(settings, value => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value))
  } catch {
    // Storage is optional.
  }
})

const overrides = reactive<Record<string, string>>({})
const selected = reactive<Record<string, boolean>>({})
const results = reactive<Record<string, { ok: boolean; message: string }>>({})
const applying = ref(false)
const errorText = ref('')

// A new numbering style replaces the numbers typed by hand and the last results,
// so tracks written before can be renumbered.
watch(() => [settings.style, settings.step, settings.y, settings.z], () => {
  for (const key of Object.keys(overrides)) delete overrides[key]
  for (const key of Object.keys(results)) delete results[key]
})

type RowStatus = 'create' | 'update' | 'unchanged' | 'invalid' | 'blocked' | 'conflict'

interface CueRow {
  index: number
  track: CueTrack
  proposed: string
  cue: string
  status: RowStatus
  note: string
}

const ordered = computed(() => orderTracksForCues(props.tracks))

const baseRows = computed(() => ordered.value.map((track, index) => {
  const proposed = cueNumberFor(index, settings)
  const cue = overrides[track.path] ?? proposed
  return { index, track, proposed, cue }
}))

const rows = computed<CueRow[]>(() => {
  const planned = baseRows.value
    .filter(row => selected[row.track.path] !== false
      && !trackStructureIssue(row.track)
      && normalizeCueNumber(row.cue) !== null)
    .map(row => ({ path: row.track.path, finalCue: normalizeCueNumber(row.cue)! }))
  const conflicts = findCueConflicts(planned, props.tracks)

  return baseRows.value.map(row => {
    const structure = trackStructureIssue(row.track)
    const normalized = normalizeCueNumber(row.cue)
    let status: RowStatus
    let note = ''
    if (structure) {
      status = 'blocked'
      note = structure
    } else if (normalized === null) {
      status = 'invalid'
      note = 'Use X, X.Y or X.Y.Z (numbers only).'
    } else if (row.track.cueTag && cueKey(row.track.cueTag) === cueKey(normalized) && !conflicts[row.track.path]) {
      status = 'unchanged'
      note = 'Cue already at 30 s'
    } else if (conflicts[row.track.path]) {
      status = 'conflict'
      note = conflicts[row.track.path]
    } else if (row.track.cueTag) {
      status = 'update'
      note = `CUE ${row.track.cueTag} → ${normalized}`
    } else {
      status = 'create'
      note = `New CUE ${normalized} at 30 s`
    }
    return { ...row, status, note }
  })
})

function isActionable(row: CueRow): boolean {
  return (row.status === 'create' || row.status === 'update') && !results[row.track.path]?.ok
}

const actionableRows = computed(() => rows.value.filter(isActionable))
const selectedRows = computed(() => actionableRows.value.filter(row => selected[row.track.path] !== false))
const allSelected = computed(() => actionableRows.value.length > 0
  && actionableRows.value.every(row => selected[row.track.path] !== false))
const blockingRows = computed(() => rows.value.filter(row =>
  selected[row.track.path] !== false && (row.status === 'conflict' || row.status === 'invalid')))

function selectAll(event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  for (const row of actionableRows.value) selected[row.track.path] = checked
}

function toggle(row: CueRow, event: Event) {
  selected[row.track.path] = (event.target as HTMLInputElement).checked
}

function setCue(row: CueRow, event: Event) {
  const value = (event.target as HTMLInputElement).value
  delete results[row.track.path]
  if (value.trim() === row.proposed) delete overrides[row.track.path]
  else overrides[row.track.path] = value
}

async function refresh() {
  errorText.value = ''
  try {
    await props.api.refreshTracks()
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  }
}

async function applyChanges() {
  const pending = selectedRows.value.slice()
  if (!pending.length || applying.value || blockingRows.value.length) return
  applying.value = true
  errorText.value = ''
  try {
    for (const row of pending) {
      const path = row.track.path
      try {
        const result = await props.api.setCueTag({ path, cue: normalizeCueNumber(row.cue)! })
        if (!result.ok) throw new Error(result.error || 'Operation failed.')
        let message = 'Cue already up to date'
        if (result.action === 'created') message = 'Cue created'
        else if (result.action === 'updated') message = 'Cue updated'
        results[path] = { ok: true, message }
      } catch (error) {
        results[path] = { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    }
    await refresh()
  } finally {
    applying.value = false
  }
}

const statusLabels: Record<RowStatus, string> = {
  create: 'New cue',
  update: 'Cue to update',
  unchanged: 'Up to date',
  invalid: 'Invalid number',
  blocked: 'Cannot place',
  conflict: 'Duplicate',
}

const statusColor: Record<RowStatus, string> = {
  create: 'var(--ac-new)',
  update: 'var(--ac-warn)',
  unchanged: 'var(--ac-ok)',
  invalid: 'var(--ac-bad)',
  blocked: 'var(--ac-bad)',
  conflict: 'var(--ac-bad)',
}
</script>

<template>
  <div class="cues">
    <section class="panel settings-panel">
      <div>
        <h2>Automatic cues</h2>
        <p>
          Adds one CUE tag per track at {{ CUE_SECONDS }} s, in section 0, before the TC tag at the start of the second section.
          Every track gets a different cue number. Tracks are numbered in show order: by TC tag first, then by name for tracks without TC.
        </p>
      </div>
      <div class="fields">
        <label>
          Numbering
          <select v-model="settings.style" :disabled="applying">
            <option v-for="option in cueStyles" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <template v-if="settings.style === 'xyz'">
          <label>
            Y (fixed)
            <input v-model.number="settings.y" class="mono" type="number" min="0" step="1" :disabled="applying">
          </label>
          <label>
            Z (fixed)
            <input v-model.number="settings.z" class="mono" type="number" min="0" step="1" :disabled="applying">
          </label>
        </template>
        <label v-else>
          Increment
          <input v-model.number="settings.step" class="mono" type="number" min="1" step="1" :disabled="applying">
        </label>
        <button class="secondary" :disabled="applying || !designerConnected" @click="refresh">Reload tracks</button>
      </div>
      <p class="hint">
        <template v-if="settings.style === 'xyz'">
          X is the track position (1, 2, 3…); Y and Z are the same for every track, for example {{ cueNumberFor(0, settings) }}, {{ cueNumberFor(1, settings) }}, {{ cueNumberFor(2, settings) }}.
        </template>
        <template v-else>
          Example: {{ cueNumberFor(0, settings) }}, {{ cueNumberFor(1, settings) }}, {{ cueNumberFor(2, settings) }}… Any number can be edited in the table.
        </template>
      </p>
      <p v-if="errorText" class="notice error">{{ errorText }}</p>
    </section>

    <section class="panel report-panel">
      <div class="report-heading">
        <div>
          <h2>Cue report</h2>
          <p>
            {{ actionableRows.length }} to write · {{ selectedRows.length }} selected · {{ tracks.length }} tracks
            <template v-if="blockingRows.length"> · {{ blockingRows.length }} to fix before applying</template>
          </p>
        </div>
        <button
          class="primary"
          :disabled="!designerConnected || !selectedRows.length || applying || blockingRows.length > 0"
          @click="applyChanges"
        >
          {{ applying ? 'Writing cues…' : `Write ${selectedRows.length} ${selectedRows.length === 1 ? 'cue' : 'cues'}` }}
        </button>
      </div>

      <p v-if="!rows.length" class="empty">This Designer project has no tracks yet.</p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="check-cell">
                <input
                  type="checkbox"
                  aria-label="Select all cues to write"
                  :checked="allSelected"
                  :disabled="!actionableRows.length || applying"
                  @change="selectAll"
                >
              </th>
              <th>#</th>
              <th>Track</th>
              <th>TC tag</th>
              <th>Cue at 30 s</th>
              <th>New cue</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="row.track.path"
              :class="[`st-${row.status}`, { completed: results[row.track.path]?.ok }]"
              :style="{ '--c': statusColor[row.status] }"
            >
              <td class="check-cell">
                <input
                  type="checkbox"
                  :aria-label="`Select ${row.track.name}`"
                  :checked="selected[row.track.path] !== false && row.status !== 'unchanged' && row.status !== 'blocked'"
                  :disabled="row.status === 'unchanged' || row.status === 'blocked' || results[row.track.path]?.ok || applying"
                  @change="toggle(row, $event)"
                >
              </td>
              <td class="row-number">{{ row.index + 1 }}</td>
              <td>
                {{ row.track.name }}
                <small class="sub mono">{{ row.track.path.replace(/^objects\/track\//, '').replace(/\.apx$/, '') }}</small>
              </td>
              <td class="mono">{{ row.track.timecode || '—' }}</td>
              <td class="mono">{{ row.track.cueTag || '—' }}</td>
              <td>
                <input
                  class="edit-field cue-field"
                  :class="{ edited: overrides[row.track.path] !== undefined }"
                  aria-label="Cue number"
                  :value="row.cue"
                  :disabled="applying || row.status === 'blocked' || results[row.track.path]?.ok"
                  @input="setCue(row, $event)"
                >
              </td>
              <td>
                <span class="state">{{ statusLabels[row.status] }}</span>
                <small v-if="results[row.track.path]" class="sub" :class="results[row.track.path].ok ? 'ok' : 'fail'">
                  {{ results[row.track.path].message }}
                </small>
                <small v-else class="sub">{{ row.note }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="report-footnote">
        Disguise cue numbers follow X, X.Y or X.Y.Z. A number counts as a duplicate when another track already uses it,
        including CUE tags at other positions; 10, 10.0 and 010 are treated as the same cue.
        Only the CUE tag at 30 s is written: sections and the TC tag are left unchanged.
      </p>
    </section>
  </div>
</template>

<style scoped>
.cues {
  --ac-ok: #81d888;
  --ac-warn: #e7c46b;
  --ac-new: #79b8f0;
  --ac-bad: #ffaaa0;
  display: grid;
  gap: 18px;
}
.settings-panel { display: grid; gap: 14px; padding: 18px 20px; }
.fields {
  display: grid;
  grid-template-columns: minmax(220px, 1.6fr) repeat(2, minmax(90px, .6fr)) auto;
  gap: 12px;
  align-items: end;
}
.fields label { display: grid; gap: 7px; min-width: 0; color: #dedede; font-size: 11px; font-weight: 600; }
.fields input, .fields select {
  width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  border: 1px solid #666666;
  border-radius: 3px;
  background: var(--designer-input);
  color: #eeeeee;
  font-size: 12px;
}
.fields input:focus, .fields select:focus { border-color: #8b8b8b; outline: none; }
.hint { font-size: 11px; }
.mono { font-family: Consolas, monospace; font-size: 12px; }
.secondary {
  min-height: 34px;
  padding: 0 15px;
  border: 1px solid #6a6a6a;
  border-radius: 4px;
  background: #505050;
  color: #eeeeee;
  font-size: 12px;
  font-weight: 650;
}
.secondary:hover:not(:disabled) { background: #5a5a5a; }
.cue-field { max-width: 130px; font-family: Consolas, monospace; }
.cue-field.edited { border-color: var(--ac-warn); }
tbody tr { box-shadow: inset 3px 0 0 var(--c); }
tbody tr.st-update { background: #4a4536; }
tbody tr.st-create { background: #3b4450; }
tbody tr.st-conflict, tbody tr.st-invalid, tbody tr.st-blocked { background: #4b3b3b; }
tbody tr.st-unchanged { color: #bdbdbd; }
tbody tr.completed { background: #3d4a3e; }
.sub { display: block; margin-top: 4px; color: #c0c0c0; font-size: 10px; }
.sub.ok { color: var(--ac-ok); }
.sub.fail { color: var(--ac-bad); }
.state {
  display: inline-flex;
  padding: 2px 9px;
  border: 1px solid var(--c);
  border-radius: 999px;
  color: var(--c);
  font-size: 11px;
  white-space: nowrap;
}
.empty { padding: 24px 20px; border-top: 1px solid var(--designer-border); text-align: center; }
@media (max-width: 850px) {
  .fields { grid-template-columns: 1fr 1fr; }
}
</style>
