<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  base64ToBytes,
  buildSheetModels,
  bytesToBase64,
  diffSnapshots,
  readWorkbook,
  sheetFileName,
  snapshotOf,
  snapshotsEqual,
  type CellChange,
  type SheetModel,
  type SheetSnapshot,
} from './projectSheet'
import { writeStyledWorkbook } from './sheetWorkbook'
import type { SpreadsheetApi, SheetWriteResult } from './spreadsheetApi'

const props = defineProps<{
  designerConnected: boolean
  designerEndpoint: string
  pluginVersion: string
  api: SpreadsheetApi
}>()

interface StoredState {
  folder: string
  /** True once the user typed or picked a folder; until then the default applies. */
  folderChosen: boolean
  auto: boolean
  /** Fingerprint and content of the last file TrackForge wrote, per file path. */
  written: Record<string, { fingerprint: string; snapshot: SheetSnapshot }>
}

const storagePrefix = 'trackforge.sheet.'
const projectName = ref('')
const projectFolder = ref('')
const loadingProject = ref(true)
const settings = reactive<StoredState>({ folder: '', folderChosen: false, auto: false, written: {} })
const defaultFolder = ref('')
const choosing = ref(false)
const busy = ref(false)
const statusText = ref('')
const errorText = ref('')
const lastPath = ref('')
const conflict = ref<{ path: string; known: boolean; changes: CellChange[]; unreadable: boolean } | null>(null)
let pendingTimer: ReturnType<typeof setTimeout> | null = null
let rerun = false

const fileName = computed(() => sheetFileName(projectName.value))
const storageKey = computed(() => storagePrefix + (projectName.value || 'default'))
const canSync = computed(() => props.designerConnected && !loadingProject.value && Boolean(settings.folder.trim()))

function loadSettings() {
  let saved: Partial<StoredState> = {}
  try {
    saved = JSON.parse(localStorage.getItem(storageKey.value) || '{}')
  } catch {
    saved = {}
  }
  // The default folder (D:\ when the drive exists, else the project folder)
  // applies until the user chooses one.
  settings.folderChosen = Boolean(saved.folderChosen && saved.folder)
  settings.folder = settings.folderChosen ? saved.folder! : (defaultFolder.value || projectFolder.value)
  // On by default, so the sheet is created and kept updated without a first
  // click, whatever the import source.
  settings.auto = saved.auto === undefined ? true : Boolean(saved.auto)
  settings.written = saved.written && typeof saved.written === 'object' ? saved.written : {}
}

function saveSettings() {
  try {
    localStorage.setItem(storageKey.value, JSON.stringify(settings))
  } catch {
    // Without storage the sheet still works; manual edits are then always
    // reported because the last written content is unknown.
  }
}

watch(() => [settings.folder, settings.folderChosen, settings.auto], saveSettings)

function targetKey(): string {
  return `${settings.folder.trim().replace(/[\\/]+$/, '')}|${fileName.value}`.toLowerCase()
}

function time(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

async function loadProject() {
  loadingProject.value = true
  try {
    const info = await props.api.getProjectInfo()
    projectName.value = info.name
    projectFolder.value = info.folder
    defaultFolder.value = info.defaultFolder ?? ''
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    loadSettings()
    loadingProject.value = false
  }
  // Pick up changes made directly in Designer while the plugin was closed.
  scheduleSync()
}

function useProjectFolder() {
  settings.folder = projectFolder.value
  settings.folderChosen = true
}

function folderTyped() {
  settings.folderChosen = true
}

async function browseFolder() {
  if (choosing.value || busy.value) return
  choosing.value = true
  errorText.value = ''
  try {
    const result = await props.api.chooseFolder(settings.folder.trim())
    if (!result.ok) throw new Error(result.error || 'Could not open the folder dialog.')
    if (!result.cancelled && result.folder) {
      settings.folder = result.folder
      settings.folderChosen = true
      scheduleSync()
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    choosing.value = false
  }
}

async function write(models: SheetModel[], force: boolean): Promise<SheetWriteResult> {
  const key = targetKey()
  return props.api.writeSheet({
    folder: settings.folder.trim(),
    filename: fileName.value,
    data: bytesToBase64(await writeStyledWorkbook(models)),
    expected: settings.written[key]?.fingerprint ?? '',
    force,
  })
}

/**
 * Rebuilds the sheet from Designer and writes it. Manual edits found in the
 * file are never overwritten without the user's choice, unless force.
 */
async function sync(mode: 'manual' | 'auto', force = false) {
  if (!canSync.value) return
  if (busy.value) {
    rerun = true
    return
  }
  busy.value = true
  errorText.value = ''
  if (mode === 'manual' || force) conflict.value = null
  try {
    const models = buildSheetModels(await props.api.getSheetData(), {
      projectName: projectName.value,
      projectFolder: projectFolder.value,
      fileName: fileName.value,
      designerEndpoint: props.designerEndpoint,
      pluginVersion: props.pluginVersion,
      generatedAt: new Date(),
    })
    const snapshot = snapshotOf(models)
    const key = targetKey()
    const previous = settings.written[key]
    if (mode === 'auto' && !force && previous && snapshotsEqual(previous.snapshot, snapshot)) return

    let result = await write(models, force)
    if (!result.ok && result.kind === 'modified') {
      let changes: CellChange[] = []
      let unreadable = !result.current
      if (result.current) {
        try {
          changes = diffSnapshots(previous?.snapshot ?? {}, readWorkbook(base64ToBytes(result.current)))
        } catch {
          unreadable = true
        }
      }
      if (previous && !unreadable && !changes.length) {
        // Saved again (for example by Excel) without changing any value.
        result = await write(models, true)
      } else {
        conflict.value = { path: result.path ?? fileName.value, known: Boolean(previous), changes, unreadable }
        statusText.value = ''
        return
      }
    }
    if (!result.ok) throw new Error(result.error || 'Could not write the spreadsheet.')

    settings.written[key] = { fingerprint: result.fingerprint ?? '', snapshot }
    if (mode === 'manual') settings.auto = true
    saveSettings()
    conflict.value = null
    lastPath.value = result.path ?? ''
    const verb = result.created ? 'Created' : result.unchanged ? 'Already up to date' : 'Updated'
    statusText.value = `${verb} at ${time()}`
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    if (rerun) {
      rerun = false
      scheduleSync()
    }
  }
}

function overwrite() {
  void sync('manual', true)
}

function keepEdits() {
  settings.auto = false
  conflict.value = null
  statusText.value = 'Your edits were kept. Automatic updates are paused until you update the sheet again.'
}

function scheduleSync() {
  // Automatic writes need the real project name, never the fallback name.
  if (!settings.auto || conflict.value || !canSync.value || !projectName.value) return
  if (pendingTimer) clearTimeout(pendingTimer)
  pendingTimer = setTimeout(() => {
    pendingTimer = null
    void sync('auto')
  }, 700)
}

onBeforeUnmount(() => {
  if (pendingTimer) clearTimeout(pendingTimer)
})

watch(() => props.designerConnected, connected => {
  if (connected && !projectName.value) void loadProject()
}, { immediate: true })

const changeSummary = computed(() => {
  const changes = conflict.value?.changes ?? []
  return { shown: changes.slice(0, 8), more: Math.max(0, changes.length - 8) }
})

defineExpose({
  /** Call after any action that changed tracks, cues or tags in Designer. */
  notifyDesignerChanged: scheduleSync,
})
</script>

<template>
  <section class="sheet-bar" :class="{ warning: conflict }">
    <div class="sheet-main">
      <div class="sheet-title">
        <strong>Project spreadsheet</strong>
        <small>{{ loadingProject ? 'Reading project…' : fileName }}</small>
      </div>
      <label class="sheet-folder">
        <span>Folder</span>
        <input
          v-model="settings.folder"
          class="edit-field"
          placeholder="D:\path\to\folder"
          spellcheck="false"
          :disabled="busy || choosing"
          @input="folderTyped"
        >
      </label>
      <button
        class="secondary"
        :disabled="!designerConnected || busy || choosing"
        title="Opens a Windows folder dialog on the Designer computer; Designer waits until it is closed"
        @click="browseFolder"
      >
        {{ choosing ? 'Choosing…' : 'Browse…' }}
      </button>
      <button
        v-if="projectFolder && settings.folder !== projectFolder"
        class="text-button sheet-link"
        :disabled="busy"
        @click="useProjectFolder"
      >
        Use project folder
      </button>
      <label class="sheet-auto" title="Rewrite the sheet after every change made with TrackForge">
        <input v-model="settings.auto" type="checkbox" :disabled="busy || !settings.folder.trim()">
        Auto-update
      </label>
      <button class="primary" :disabled="!canSync || busy" @click="sync('manual')">
        {{ busy ? 'Writing…' : 'Update / create sheet' }}
      </button>
    </div>
    <p v-if="statusText && !conflict" class="sheet-status" :title="lastPath">{{ statusText }}<template v-if="lastPath"> · {{ lastPath }}</template></p>
    <p v-if="errorText" class="sheet-status failure">{{ errorText }}</p>

    <div v-if="conflict" class="sheet-conflict">
      <p v-if="!conflict.known">
        <strong>{{ conflict.path }}</strong> already exists and was not written by TrackForge on this computer.
        Overwrite it with the current Designer data?
      </p>
      <p v-else-if="conflict.unreadable">
        <strong>{{ conflict.path }}</strong> was changed outside TrackForge and could not be compared.
        Overwrite it with the current Designer data?
      </p>
      <template v-else>
        <p>
          <strong>{{ conflict.path }}</strong> was edited by hand since TrackForge last wrote it
          ({{ conflict.changes.length }} {{ conflict.changes.length === 1 ? 'cell' : 'cells' }} changed).
          Updating the sheet will replace these edits with the current Designer data.
        </p>
        <ul class="sheet-changes">
          <li v-for="change in changeSummary.shown" :key="`${change.sheet}!${change.cell}`">
            <code>{{ change.sheet }}!{{ change.cell }}</code>
            <span class="was">{{ change.written || '(empty)' }}</span>
            →
            <span class="now">{{ change.current || '(empty)' }}</span>
          </li>
          <li v-if="changeSummary.more">and {{ changeSummary.more }} more</li>
        </ul>
      </template>
      <div class="sheet-actions">
        <button class="primary" :disabled="busy" @click="overwrite">Overwrite</button>
        <button class="secondary" :disabled="busy" @click="keepEdits">Keep my edits</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sheet-bar { display: grid; gap: 8px; padding: 12px 16px; border: 1px solid var(--designer-border); border-radius: 6px; background: var(--designer-panel); }
.sheet-bar.warning { border-color: #8a7440; }
.sheet-main { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.sheet-title { display: grid; gap: 2px; min-width: 170px; }
.sheet-title strong { font-size: 13px; }
.sheet-title small { color: var(--designer-muted); font-size: 11px; }
.sheet-folder { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 240px; color: #dedede; font-size: 11px; font-weight: 600; }
.sheet-folder input { flex: 1; font-family: Consolas, monospace; }
.sheet-link { margin-left: 0; font-size: 11px; }
.sheet-auto { display: inline-flex; align-items: center; gap: 6px; color: #dedede; font-size: 11px; }
.sheet-auto input { accent-color: var(--designer-green-hover); }
.sheet-status { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sheet-status.failure { color: #ffaaa0; white-space: normal; }
.sheet-conflict { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid #706344; border-radius: 4px; background: #4c4639; }
.sheet-conflict p { color: #eeeeee; font-size: 12px; }
.sheet-changes { margin: 0; padding-left: 18px; color: #dddddd; font-size: 11px; line-height: 1.6; }
.sheet-changes code { margin-right: 6px; color: #e7c46b; }
.sheet-changes .was { color: #c0c0c0; text-decoration: line-through; }
.sheet-changes .now { color: #ffffff; }
.sheet-actions { display: flex; gap: 10px; }
.secondary { min-height: 38px; padding: 0 15px; border: 1px solid #777777; border-radius: 4px; background: #555555; color: #eeeeee; font-size: 12px; font-weight: 650; }
.secondary:hover:not(:disabled) { background: #606060; }
</style>
