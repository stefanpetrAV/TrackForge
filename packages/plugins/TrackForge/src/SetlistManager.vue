<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { orderTracksForCues } from './cueNumbering'
import { readOrderDocument } from './orderDocument'
import {
  fetchActiveTransports,
  gotoTrackBody,
  matchRunningOrder,
  moveItem,
  planSetlistWrite,
  sendTransportCommand,
  setlistPathFor,
  transportBody,
  type ActiveTransport,
  type DesignerSetlist,
  type DesignerTransport,
  type OrderMatch,
  type OrderRow,
  type SetlistApi,
  type TransportCommand,
} from './setlist'

interface SetlistTrack {
  name: string
  path: string
  timecode: string
  cueTag: string
  lengthSeconds: number | null
}

const props = defineProps<{
  designerConnected: boolean
  designerEndpoint: string
  tracks: SetlistTrack[]
  api: SetlistApi
  /** True while the tab is shown; live transport status is polled only then. */
  active: boolean
}>()

const NEW_SETLIST = '__new__'

const setlists = ref<DesignerSetlist[]>([])
const transports = ref<DesignerTransport[]>([])
const trackUids = ref<Record<string, string>>({})
const folder = ref('objects/setlist/')
const loading = ref(false)
const writing = ref(false)
const errorText = ref('')
const resultText = ref('')
const loaded = ref(false)

const selectedPath = ref(NEW_SETLIST)
const newName = ref('')
const assignTransport = ref('')
/** Track paths in setlist order, as edited in the plugin. */
const order = ref<string[]>([])

const trackByPath = computed(() => new Map(props.tracks.map(track => [track.path, track])))
const selectedSetlist = computed(() => setlists.value.find(item => item.path === selectedPath.value) ?? null)
const designerOrder = computed(() => selectedSetlist.value?.tracks.map(track => track.path) ?? [])
const plan = computed(() => planSetlistWrite(designerOrder.value, order.value))
const missingTracks = computed(() => order.value.filter(path => !trackByPath.value.has(path)))
const availableTracks = computed(() => orderTracksForCues(props.tracks.filter(track => !order.value.includes(track.path))))
const editableSetlists = computed(() => setlists.value.filter(item => !item.automatic))
const transportsUsing = (path: string) => transports.value.filter(item => item.setlistPath === path)

const newPath = computed(() => setlistPathFor(newName.value, folder.value))
const nameTaken = computed(() => selectedPath.value === NEW_SETLIST && newPath.value !== ''
  && setlists.value.some(item => item.path === newPath.value))
const needsAssign = computed(() => {
  if (!assignTransport.value) return false
  const transport = transports.value.find(item => item.path === assignTransport.value)
  return !transport || transport.setlistPath !== selectedPath.value
})

const canWrite = computed(() => props.designerConnected && !writing.value && order.value.length > 0
  && !missingTracks.value.length && !selectedSetlist.value?.automatic
  && (selectedPath.value !== NEW_SETLIST || (newPath.value !== '' && !nameTaken.value))
  && (plan.value !== 'unchanged' || needsAssign.value || selectedPath.value === NEW_SETLIST))

const planText = computed(() => {
  if (selectedPath.value === NEW_SETLIST) {
    if (!order.value.length) return 'Add tracks, or read the order from a document, to create a setlist.'
    if (!newName.value.trim()) return 'Give the new setlist a name.'
    if (nameTaken.value) return 'A setlist with this name already exists: select it in the list to update it.'
    return `A new setlist with ${order.value.length} tracks will be created in Designer.`
  }
  if (selectedSetlist.value?.automatic) return 'This is an automatic setlist: Designer fills it by itself, so it cannot be edited.'
  switch (plan.value) {
    case 'empty': return 'The setlist needs at least one track.'
    case 'unchanged': return needsAssign.value ? 'Same tracks as in Designer; only the transport will change.' : 'In step with Designer.'
    case 'append': return `${order.value.length - designerOrder.value.length} tracks will be added at the end.`
    default: return 'Order changed or tracks removed. Designer cannot move or remove tracks in a setlist, so TrackForge builds it again in this order, points the transports at it and moves the old one to the Designer trash.'
  }
})

function loadSelected() {
  resultText.value = ''
  if (selectedSetlist.value) {
    order.value = selectedSetlist.value.tracks.map(track => track.path)
    const using = transportsUsing(selectedSetlist.value.path)
    if (using.length) assignTransport.value = using[0].path
  } else {
    order.value = []
  }
}

watch(selectedPath, loadSelected)

async function reload(keepEdits = false) {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  try {
    const state = await props.api.getState()
    if (!state.ok) throw new Error(state.error || 'Could not read the setlists from Designer.')
    setlists.value = state.setlists ?? []
    transports.value = state.transports ?? []
    trackUids.value = state.trackUids ?? {}
    folder.value = state.folder || 'objects/setlist/'
    if (!transports.value.some(item => item.path === playTransport.value)) {
      playTransport.value = transports.value[0]?.path ?? ''
    }
    if (!loaded.value) {
      loaded.value = true
      const first = state.currentSetlistPath && setlists.value.some(item => item.path === state.currentSetlistPath)
        ? state.currentSetlistPath
        : (transports.value.find(item => item.setlistPath)?.setlistPath ?? editableSetlists.value[0]?.path)
      if (first) selectedPath.value = first
      if (!keepEdits) loadSelected()
    } else if (!keepEdits) {
      if (selectedPath.value !== NEW_SETLIST && !selectedSetlist.value) selectedPath.value = NEW_SETLIST
      loadSelected()
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
}

function move(index: number, delta: number) {
  order.value = moveItem(order.value, index, index + delta)
}

function remove(index: number) {
  order.value = order.value.filter((_, position) => position !== index)
}

function add(path: string) {
  if (!order.value.includes(path)) order.value = [...order.value, path]
}

function addAllInShowOrder() {
  order.value = [...order.value, ...availableTracks.value.map(track => track.path)]
}

// Drag and drop inside the order table.
const dragIndex = ref<number | null>(null)
function onDrop(index: number) {
  if (dragIndex.value !== null && dragIndex.value !== index) order.value = moveItem(order.value, dragIndex.value, index)
  dragIndex.value = null
}

async function write() {
  if (!canWrite.value) return
  writing.value = true
  errorText.value = ''
  resultText.value = ''
  try {
    const result = await props.api.write({
      path: selectedPath.value === NEW_SETLIST ? '' : selectedPath.value,
      name: selectedPath.value === NEW_SETLIST ? newName.value.trim() : (selectedSetlist.value?.name ?? ''),
      tracks: order.value.slice(),
      transports: assignTransport.value ? [assignTransport.value] : [],
    })
    if (!result.ok) throw new Error(result.error || 'Designer did not write the setlist.')
    const messages: Record<string, string> = {
      created: 'Setlist created',
      unchanged: 'Setlist already up to date',
      appended: 'Tracks added to the setlist',
      rebuilt: 'Setlist rebuilt in the new order; the old one is in the Designer trash',
    }
    resultText.value = `${messages[result.action ?? 'unchanged']}${result.assigned?.length ? ' and assigned to the transport' : ''}.`
    if (result.path) selectedPath.value = result.path
    newName.value = ''
    await reload(true)
    loadSelected()
    // The spreadsheet lists the setlists too.
    await props.api.refreshTracks()
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    writing.value = false
  }
}

// ---------------------------------------------------------------------------
// Running order from a document
// ---------------------------------------------------------------------------

const documentName = ref('')
const documentRows = ref<OrderRow[]>([])
const documentError = ref('')
const readingDocument = ref(false)
const manualPicks = reactive<Record<number, string>>({})
const showIgnored = ref(false)

const documentMatch = computed<OrderMatch | null>(() => {
  if (!documentRows.value.length) return null
  return matchRunningOrder(documentRows.value, props.tracks)
})

/** Matched lines plus the lines given a track by hand, in document order. */
const documentOrder = computed(() => {
  const match = documentMatch.value
  if (!match) return []
  const lines = [
    ...match.matched,
    ...match.unmatched
      .filter(line => manualPicks[line.source])
      .map(line => ({ source: line.source, text: line.text, path: manualPicks[line.source], how: 'manual' as const })),
  ].sort((a, b) => a.source - b.source)
  const seen = new Set<string>()
  return lines.filter(line => !seen.has(line.path) && seen.add(line.path))
})

async function handleDocument(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  readingDocument.value = true
  documentError.value = ''
  documentRows.value = []
  for (const key of Object.keys(manualPicks)) delete manualPicks[Number(key)]
  documentName.value = file.name
  try {
    const document = await readOrderDocument(file)
    documentRows.value = document.rows
    if (!matchRunningOrder(document.rows, props.tracks).matched.length) {
      documentError.value = 'No line of the document names a track of this project.'
    }
  } catch (error) {
    documentError.value = error instanceof Error ? error.message : String(error)
  } finally {
    readingDocument.value = false
    input.value = ''
  }
}

function useDocumentOrder() {
  order.value = documentOrder.value.map(line => line.path)
  resultText.value = ''
}

function closeDocument() {
  documentRows.value = []
  documentName.value = ''
  documentError.value = ''
}

const howLabels = { exact: 'Same name', contains: 'Name in line', similar: 'Similar name', manual: 'Chosen by hand' }

// ---------------------------------------------------------------------------
// Playback (Designer REST API)
// ---------------------------------------------------------------------------

const playTransport = ref('')
const live = ref<ActiveTransport[] | null>(null)
const commandError = ref('')
const sending = ref(false)

const playTransportInfo = computed(() => transports.value.find(item => item.path === playTransport.value) ?? null)
const liveTransport = computed(() => {
  const info = playTransportInfo.value
  if (!info || !live.value) return null
  return live.value.find(item => (info.uid && item.uid === info.uid) || item.name === info.name) ?? null
})
const nowPlaying = computed(() => liveTransport.value?.currentTrack?.name || playTransportInfo.value?.trackName || '')

function transportRef() {
  const info = playTransportInfo.value
  return { uid: info?.uid || undefined, name: info?.name ?? '' }
}

async function command(name: TransportCommand) {
  if (!playTransportInfo.value) return
  await run(() => sendTransportCommand(props.designerEndpoint, name, transportBody(transportRef())))
}

async function goToTrack(path: string, play: boolean) {
  const track = trackByPath.value.get(path)
  if (!playTransportInfo.value || !track) return
  await run(async () => {
    await sendTransportCommand(props.designerEndpoint, 'gototrack',
      gotoTrackBody(transportRef(), { uid: trackUids.value[path] || undefined, name: track.name }))
    if (play) await sendTransportCommand(props.designerEndpoint, 'play', transportBody(transportRef()))
  })
}

async function run(action: () => Promise<void>) {
  sending.value = true
  commandError.value = ''
  try {
    await action()
    await poll()
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : String(error)
  } finally {
    sending.value = false
  }
}

async function poll() {
  if (!props.designerConnected) return
  live.value = await fetchActiveTransports(props.designerEndpoint)
}

let timer: ReturnType<typeof setInterval> | null = null
watch(() => props.active && props.designerConnected, on => {
  if (timer) clearInterval(timer)
  timer = null
  if (!on) return
  if (!loaded.value) void reload()
  void poll()
  timer = setInterval(() => void poll(), 2000)
}, { immediate: true })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

function isNowPlaying(path: string) {
  const track = trackByPath.value.get(path)
  const current = liveTransport.value?.currentTrack
  if (current && trackUids.value[path] && current.uid === trackUids.value[path]) return true
  if (current?.name && track && current.name === track.name) return true
  return !current && playTransportInfo.value?.trackPath === path
}

function formatLength(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return ''
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const totalLength = computed(() => order.value.reduce((sum, path) => sum + (trackByPath.value.get(path)?.lengthSeconds ?? 0), 0))
</script>

<template>
  <div class="setlist">
    <section class="panel settings-panel">
      <div class="heading">
        <div>
          <h2>Setlist</h2>
          <p>Build the show running order, write it to Designer as a setlist and assign it to a transport.</p>
        </div>
        <button class="secondary" :disabled="loading || !designerConnected" @click="reload()">
          {{ loading ? 'Reading…' : 'Reload from Designer' }}
        </button>
      </div>
      <div class="fields">
        <label>
          Setlist
          <select v-model="selectedPath" :disabled="writing">
            <option :value="NEW_SETLIST">+ New setlist</option>
            <option v-for="item in setlists" :key="item.path" :value="item.path">
              {{ item.name }}{{ item.automatic ? ' (automatic)' : '' }} · {{ item.tracks.length }} tracks
            </option>
          </select>
        </label>
        <label v-if="selectedPath === NEW_SETLIST">
          Name
          <input v-model="newName" placeholder="e.g. Tour 2027" :disabled="writing">
        </label>
        <label>
          Assign to transport
          <select v-model="assignTransport" :disabled="writing">
            <option value="">Do not assign</option>
            <option v-for="item in transports" :key="item.path" :value="item.path">
              {{ item.name }}{{ item.setlistPath ? ` (now: ${setlists.find(s => s.path === item.setlistPath)?.name ?? item.setlistPath})` : '' }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="selectedSetlist && transportsUsing(selectedSetlist.path).length" class="hint">
        Used by {{ transportsUsing(selectedSetlist.path).map(item => item.name).join(', ') }}.
      </p>
      <p v-if="errorText" class="notice error">{{ errorText }}</p>
    </section>

    <section class="panel doc-panel">
      <div class="heading">
        <div>
          <h2>Order from a document</h2>
          <p>Read the running order from an Excel, CSV or PDF file. Timecodes are not needed: each line is matched to a track by its name, numbering and durations are ignored.</p>
        </div>
        <label class="file-button" :class="{ disabled: readingDocument }">
          {{ readingDocument ? 'Reading…' : 'Choose file' }}
          <input type="file" accept=".xlsx,.xls,.csv,.txt,.pdf" :disabled="readingDocument" @change="handleDocument">
        </label>
      </div>
      <p v-if="documentError" class="notice error">{{ documentError }}</p>
      <template v-if="documentMatch">
        <p class="doc-summary">
          <strong>{{ documentName }}</strong> ·
          {{ documentOrder.length }} tracks found ·
          {{ documentMatch.unmatched.length }} lines without a track
          <template v-if="documentMatch.repeated.length"> · {{ documentMatch.repeated.length }} repeated</template>
        </p>
        <div class="table-wrap doc-table">
          <table>
            <thead>
              <tr><th>#</th><th>Line in the document</th><th>Track</th><th>Match</th></tr>
            </thead>
            <tbody>
              <tr v-for="(line, index) in documentOrder" :key="line.source">
                <td class="row-number">{{ index + 1 }}</td>
                <td>{{ line.text }}</td>
                <td>{{ trackByPath.get(line.path)?.name ?? line.path }}</td>
                <td><span class="how" :class="`how-${line.how}`">{{ howLabels[line.how] }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <details v-if="documentMatch.unmatched.length || documentMatch.repeated.length" :open="showIgnored" @toggle="showIgnored = ($event.target as HTMLDetailsElement).open">
          <summary>Lines without a track ({{ documentMatch.unmatched.length }}){{ documentMatch.repeated.length ? ` and repeated (${documentMatch.repeated.length})` : '' }}</summary>
          <p class="hint">Headers, notes and songs with a different name end up here. Pick a track to put a line in the order.</p>
          <div class="table-wrap doc-table">
            <table>
              <tbody>
                <tr v-for="line in documentMatch.unmatched" :key="`u${line.source}`">
                  <td class="row-number">{{ line.source }}</td>
                  <td>{{ line.text }}</td>
                  <td>
                    <select class="edit-field" :value="manualPicks[line.source] ?? ''" @change="manualPicks[line.source] = ($event.target as HTMLSelectElement).value">
                      <option value="">Ignore</option>
                      <option v-for="track in tracks" :key="track.path" :value="track.path">{{ track.name }}</option>
                    </select>
                  </td>
                </tr>
                <tr v-for="line in documentMatch.repeated" :key="`r${line.source}`" class="muted">
                  <td class="row-number">{{ line.source }}</td>
                  <td>{{ line.text }}</td>
                  <td>Repeated: {{ trackByPath.get(line.path)?.name }} is already earlier in the order</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
        <div class="actions">
          <button class="secondary" @click="closeDocument">Close</button>
          <button class="primary" :disabled="!documentOrder.length" @click="useDocumentOrder">
            Use this order ({{ documentOrder.length }} tracks)
          </button>
        </div>
      </template>
    </section>

    <section class="panel order-panel">
      <div class="heading">
        <div>
          <h2>Running order</h2>
          <p>{{ order.length }} tracks<template v-if="totalLength"> · {{ formatLength(totalLength) }} in total</template>. Drag rows or use the arrows to change the order.</p>
        </div>
        <button class="primary" :disabled="!canWrite" @click="write">
          {{ writing ? 'Writing…' : (selectedPath === NEW_SETLIST ? 'Create setlist in Designer' : 'Write setlist to Designer') }}
        </button>
      </div>
      <p class="plan" :class="`plan-${selectedPath === NEW_SETLIST ? 'new' : plan}`">{{ planText }}</p>
      <p v-if="missingTracks.length" class="notice error">
        These tracks are no longer in Designer; remove them before writing: {{ missingTracks.join(', ') }}
      </p>
      <p v-if="resultText" class="notice ok">{{ resultText }}</p>
      <div class="order-grid">
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>#</th><th>Track</th><th>TC</th><th>Cue</th><th>Length</th><th></th></tr>
            </thead>
            <tbody>
              <tr
                v-for="(path, index) in order"
                :key="path"
                draggable="true"
                :class="{ dragging: dragIndex === index, playing: isNowPlaying(path) }"
                @dragstart="dragIndex = index"
                @dragover.prevent
                @drop="onDrop(index)"
                @dragend="dragIndex = null"
              >
                <td class="row-number">{{ index + 1 }}</td>
                <td>
                  {{ trackByPath.get(path)?.name ?? path }}
                  <small v-if="isNowPlaying(path)" class="sub live">On the transport</small>
                </td>
                <td class="mono">{{ trackByPath.get(path)?.timecode || '—' }}</td>
                <td class="mono">{{ trackByPath.get(path)?.cueTag || '—' }}</td>
                <td class="mono">{{ formatLength(trackByPath.get(path)?.lengthSeconds ?? null) }}</td>
                <td class="row-actions">
                  <button class="icon" title="Move up" :disabled="index === 0" @click="move(index, -1)">↑</button>
                  <button class="icon" title="Move down" :disabled="index === order.length - 1" @click="move(index, 1)">↓</button>
                  <button class="icon" title="Go to this track on the transport" :disabled="!playTransportInfo || sending" @click="goToTrack(path, false)">⇥</button>
                  <button class="icon" title="Remove from the setlist" @click="remove(index)">✕</button>
                </td>
              </tr>
              <tr v-if="!order.length"><td colspan="6" class="empty">No tracks in the running order.</td></tr>
            </tbody>
          </table>
        </div>
        <div class="available">
          <div class="available-head">
            <h3>Other tracks ({{ availableTracks.length }})</h3>
            <button class="secondary small" :disabled="!availableTracks.length" @click="addAllInShowOrder">Add all</button>
          </div>
          <ul>
            <li v-for="track in availableTracks" :key="track.path">
              <button class="icon" title="Add at the end" @click="add(track.path)">+</button>
              <span>{{ track.name }}</span>
              <small class="mono">{{ track.timecode }}</small>
            </li>
            <li v-if="!availableTracks.length" class="muted">Every track is in the running order.</li>
          </ul>
        </div>
      </div>
    </section>

    <section class="panel play-panel">
      <div class="heading">
        <div>
          <h2>Playback</h2>
          <p>Sends commands to the transport through Designer's API.</p>
        </div>
        <label class="inline">
          Transport
          <select v-model="playTransport">
            <option v-if="!transports.length" value="">No transport found</option>
            <option v-for="item in transports" :key="item.path" :value="item.path">{{ item.name }}</option>
          </select>
        </label>
      </div>
      <p class="now">
        Now on the transport: <strong>{{ nowPlaying || '—' }}</strong>
        <template v-if="liveTransport?.playmode"> · {{ liveTransport.playmode }}</template>
        <template v-else-if="live === null && designerConnected"> · live status not available</template>
      </p>
      <div class="transport-buttons">
        <button class="secondary" :disabled="!playTransportInfo || sending" @click="command('gotoprevtrack')">⏮ Previous track</button>
        <button class="secondary" :disabled="!playTransportInfo || sending" @click="command('returntostart')">↺ Start of track</button>
        <button class="primary" :disabled="!playTransportInfo || sending" @click="command('play')">▶ Play</button>
        <button class="secondary" :disabled="!playTransportInfo || sending" @click="command('playsection')">▶| Play section</button>
        <button class="secondary" :disabled="!playTransportInfo || sending" @click="command('stop')">■ Stop</button>
        <button class="secondary" :disabled="!playTransportInfo || sending" @click="command('gotonexttrack')">Next track ⏭</button>
      </div>
      <p v-if="commandError" class="notice error">{{ commandError }}</p>
      <p class="hint">Previous and next follow the setlist assigned to the transport in Designer, so write the setlist first.</p>
    </section>
  </div>
</template>

<style scoped>
.setlist { display: grid; gap: 18px; }
.panel { display: grid; gap: 12px; padding: 18px 20px; }
.heading { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; }
.heading p { margin-top: 4px; }
.fields { display: grid; grid-template-columns: repeat(3, minmax(160px, 1fr)); gap: 12px; align-items: end; }
.fields label, .inline { display: grid; gap: 7px; min-width: 0; color: #dedede; font-size: 11px; font-weight: 600; }
.inline { min-width: 200px; }
.fields input, .fields select, .inline select, .edit-field {
  width: 100%;
  min-height: 32px;
  padding: 5px 8px;
  border: 1px solid #666666;
  border-radius: 3px;
  background: var(--designer-input);
  color: #eeeeee;
  font-size: 12px;
}
.hint { font-size: 11px; }
.mono { font-family: Consolas, monospace; font-size: 12px; }
.secondary {
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid #6a6a6a;
  border-radius: 4px;
  background: #505050;
  color: #eeeeee;
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}
.secondary:hover:not(:disabled) { background: #5a5a5a; }
.secondary.small { min-height: 26px; padding: 0 10px; font-size: 11px; }
.file-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid #6a6a6a;
  border-radius: 4px;
  background: #505050;
  color: #eeeeee;
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
}
.file-button input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.file-button.disabled { opacity: .6; }
.doc-summary { font-size: 12px; }
.doc-table { max-height: 260px; overflow: auto; }
details summary { cursor: pointer; font-size: 12px; color: #dedede; }
.actions { display: flex; gap: 10px; justify-content: flex-end; }
.how { display: inline-flex; padding: 1px 8px; border: 1px solid currentColor; border-radius: 999px; font-size: 10px; white-space: nowrap; }
.how-exact { color: #81d888; }
.how-contains { color: #79b8f0; }
.how-similar { color: #e7c46b; }
.how-manual { color: #c9a0f0; }
.plan { padding: 8px 12px; border-left: 3px solid #79b8f0; background: #3b4450; font-size: 12px; }
.plan-unchanged { border-left-color: #81d888; background: #3d4a3e; }
.plan-rebuild { border-left-color: #e7c46b; background: #4a4536; }
.plan-empty { border-left-color: #ffaaa0; background: #4b3b3b; }
.notice.ok { color: #81d888; }
.order-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(200px, 1fr); gap: 16px; align-items: start; }
tbody tr[draggable="true"] { cursor: grab; }
tbody tr.dragging { opacity: .5; }
tbody tr.playing { box-shadow: inset 3px 0 0 #81d888; background: #3d4a3e; }
.row-actions { display: flex; gap: 4px; justify-content: flex-end; white-space: nowrap; }
.icon {
  min-width: 26px;
  height: 26px;
  border: 1px solid #6a6a6a;
  border-radius: 3px;
  background: #505050;
  color: #eeeeee;
  font-size: 12px;
}
.icon:hover:not(:disabled) { background: #5a5a5a; }
.icon:disabled { opacity: .4; }
.sub { display: block; margin-top: 3px; font-size: 10px; }
.sub.live { color: #81d888; }
.available { border: 1px solid var(--designer-border); border-radius: 4px; padding: 10px; max-height: 460px; overflow: auto; }
.available-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.available h3 { font-size: 12px; margin: 0; }
.available ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.available li { display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; font-size: 12px; }
.muted { color: #9a9a9a; }
.empty { padding: 18px; text-align: center; }
.now { font-size: 12px; }
.transport-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 850px) {
  .fields { grid-template-columns: 1fr; }
  .order-grid { grid-template-columns: 1fr; }
  .heading { flex-direction: column; }
}
</style>
