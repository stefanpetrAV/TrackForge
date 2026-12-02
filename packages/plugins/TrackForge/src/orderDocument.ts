import * as XLSX from '@e965/xlsx'
import { parseDelimited } from './importParser'
import { pdfItemsToRows, type OrderRow, type PdfTextItem } from './setlist'

export interface OrderDocument {
  kind: 'xlsx' | 'csv' | 'pdf'
  rows: OrderRow[]
  /** Worksheet the rows come from, for spreadsheets. */
  sheet?: string
}

function gridToRows(grid: unknown[][]): OrderRow[] {
  return grid.map((row, index) => ({
    source: index + 1,
    cells: (row ?? []).map(value => (value == null ? '' : String(value).trim())),
  })).filter(row => row.cells.some(Boolean))
}

/** Every row of the first worksheet with data; no header row is needed. */
function readXlsx(buffer: ArrayBuffer): OrderDocument {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false })
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false })
    const rows = gridToRows(grid)
    if (rows.length) return { kind: 'xlsx', rows, sheet: name }
  }
  throw new Error('The Excel file has no data.')
}

function readCsv(text: string): OrderDocument {
  const content = text.replace(/^﻿/, '')
  let best: OrderRow[] = []
  let bestCells = -1
  for (const delimiter of [',', ';', '\t']) {
    const rows = gridToRows(parseDelimited(content, delimiter))
    const cells = rows.reduce((sum, row) => sum + row.cells.filter(Boolean).length, 0)
    if (cells > bestCells) {
      best = rows
      bestCells = cells
    }
  }
  if (!best.length) throw new Error('The CSV file has no data.')
  return { kind: 'csv', rows: best }
}

async function readPdf(buffer: ArrayBuffer): Promise<OrderDocument> {
  // Loaded only when a PDF is chosen, so the rest of the plugin stays small.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.js')
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.js?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise
  const items: PdfTextItem[] = []
  try {
    for (let page = 1; page <= document.numPages; page++) {
      const content = await (await document.getPage(page)).getTextContent()
      for (const item of content.items as { str?: string; transform?: number[] }[]) {
        if (!item.str || !item.transform) continue
        items.push({ page, x: item.transform[4], y: item.transform[5], text: item.str })
      }
    }
  } finally {
    await document.destroy()
  }
  const rows = pdfItemsToRows(items)
  if (!rows.length) {
    throw new Error('No text found in the PDF. A scanned PDF has no text to read: export the running order from its original program instead.')
  }
  return { kind: 'pdf', rows }
}

/** Reads a running order from an Excel, CSV or PDF file. */
export async function readOrderDocument(file: File): Promise<OrderDocument> {
  const extension = file.name.toLowerCase().split('.').pop()
  if (extension === 'xlsx' || extension === 'xls') return readXlsx(await file.arrayBuffer())
  if (extension === 'csv' || extension === 'txt') return readCsv(await file.text())
  if (extension === 'pdf') return readPdf(await file.arrayBuffer())
  throw new Error('Unsupported file type. Choose an Excel (.xlsx), CSV or PDF file.')
}
