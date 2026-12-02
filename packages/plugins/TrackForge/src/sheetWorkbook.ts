import ExcelJS from 'exceljs'
import { TRACKFORGE_LOGO_PNG_BASE64 } from './trackforgeLogo'
import { BANNER_ROWS, OVERVIEW_SHEET, type ColumnKind, type SheetModel } from './projectSheet'

// Colours follow the plugin: Designer greys with the TrackForge green.
const INK = 'FF1E1E1E'
const BANNER = 'FF262626'
const BANNER_MUTED = 'FFB5B5B5'
const GREEN = 'FF16851F'
const GREEN_LIGHT = 'FFE7F3E8'
const BAND = 'FFF5F6F5'
const BORDER = 'FFD5D8D5'
const MUTED = 'FF6B6B6B'
const FONT = 'Segoe UI'
const MONO = 'Consolas'

const kindFills: Record<string, string> = {
  TC: 'FFDCEBFB',
  CUE: 'FFE3F4E1',
  NOTE: 'FFFFF4D1',
}

const thin = { style: 'thin' as const, color: { argb: BORDER } }

function fill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

function styleBanner(sheet: ExcelJS.Worksheet, model: SheetModel, width: number) {
  const heights = [30, 20, 18, 10]
  for (let row = 1; row <= BANNER_ROWS; row++) {
    const excelRow = sheet.getRow(row)
    excelRow.height = heights[row - 1]
    for (let column = 1; column <= width; column++) {
      excelRow.getCell(column).fill = fill(row === BANNER_ROWS ? 'FFFFFFFF' : BANNER)
    }
  }
  sheet.getCell(1, 2).font = { name: FONT, size: 16, bold: true, color: { argb: 'FFFFFFFF' } }
  sheet.getCell(2, 2).font = { name: FONT, size: 11, color: { argb: 'FFE6E6E6' } }
  sheet.getCell(3, 2).font = { name: FONT, size: 9, bold: true, color: { argb: BANNER_MUTED } }
  for (let row = 1; row <= 3; row++) sheet.getCell(row, 2).alignment = { vertical: 'middle' }
  void model
}

function styleTable(sheet: ExcelJS.Worksheet, headerRow: number, columns: { kind?: ColumnKind }[], rowCount: number) {
  const header = sheet.getRow(headerRow + 1)
  header.height = 22
  columns.forEach((_, index) => {
    const cell = header.getCell(index + 1)
    cell.fill = fill(GREEN)
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.alignment = { vertical: 'middle', horizontal: 'left' }
    cell.border = { top: thin, bottom: thin, left: thin, right: thin }
  })
  for (let offset = 1; offset <= rowCount; offset++) {
    const row = sheet.getRow(headerRow + 1 + offset)
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1)
      cell.border = { top: thin, bottom: thin, left: thin, right: thin }
      cell.font = { name: column.kind === 'mono' ? MONO : FONT, size: 10, color: { argb: INK } }
      cell.alignment = {
        vertical: 'top',
        horizontal: column.kind === 'number' ? 'right' : column.kind === 'kind' ? 'center' : 'left',
        wrapText: column.kind === 'wrap',
      }
      if (offset % 2 === 0) cell.fill = fill(BAND)
      const text = String(cell.value ?? '')
      if (column.kind === 'kind' && kindFills[text]) {
        cell.fill = fill(kindFills[text])
        cell.font = { name: FONT, size: 9, bold: true, color: { argb: INK } }
      }
      if (column.kind === 'status' && text.startsWith('Newer')) {
        cell.fill = fill('FFFDE3C8')
        cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FF9A4A00' } }
      } else if (column.kind === 'status' && text) {
        cell.font = { name: FONT, size: 10, color: { argb: GREEN } }
      }
    })
  }
}

function styleOverview(sheet: ExcelJS.Worksheet, model: SheetModel) {
  for (let index = BANNER_ROWS; index < model.rows.length; index++) {
    const row = sheet.getRow(index + 1)
    const label = row.getCell(2)
    const value = row.getCell(3)
    label.font = { name: FONT, size: 10, color: { argb: MUTED } }
    value.font = { name: FONT, size: 10, bold: true, color: { argb: INK } }
    value.alignment = { horizontal: 'left' }
  }
  for (const index of model.sectionRows) {
    const row = sheet.getRow(index + 1)
    row.height = 22
    for (let column = 2; column <= 3; column++) {
      const cell = row.getCell(column)
      cell.fill = fill(GREEN_LIGHT)
      cell.border = { bottom: { style: 'medium', color: { argb: GREEN } } }
    }
    row.getCell(2).font = { name: FONT, size: 11, bold: true, color: { argb: GREEN } }
  }
}

function styleSections(sheet: ExcelJS.Worksheet, model: SheetModel, width: number) {
  for (const index of model.sectionRows) {
    const row = sheet.getRow(index + 1)
    row.height = 22
    for (let column = 1; column <= width; column++) {
      row.getCell(column).border = { bottom: { style: 'medium', color: { argb: GREEN } } }
    }
    row.getCell(1).font = { name: FONT, size: 11, bold: true, color: { argb: GREEN } }
  }
}

/** Builds the styled .xlsx file. Cell values are exactly model.rows. */
export async function writeStyledWorkbook(models: SheetModel[], logoPng = TRACKFORGE_LOGO_PNG_BASE64): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'TrackForge'
  workbook.lastModifiedBy = 'TrackForge'
  const fixedDate = new Date(Date.UTC(2026, 0, 1))
  workbook.created = fixedDate
  workbook.modified = fixedDate
  const logo = logoPng ? workbook.addImage({ base64: logoPng, extension: 'png' }) : null

  for (const model of models) {
    const width = Math.max(...model.tables.map(table => table.columns.length), 2)
    const sheet = workbook.addWorksheet(model.name, {
      views: [{
        state: model.freezeRow === null ? 'normal' : 'frozen',
        ySplit: model.freezeRow === null ? 0 : model.freezeRow + 1,
        showGridLines: false,
      }],
      properties: { tabColor: { argb: model.name === OVERVIEW_SHEET ? GREEN : 'FF4A4A4A' } },
    })
    sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 }

    // Column widths come from the widest table on the sheet.
    const widths: number[] = []
    for (const table of model.tables) {
      table.columns.forEach((column, index) => { widths[index] = Math.max(widths[index] ?? 0, column.width) })
    }
    sheet.columns = widths.map(width => ({ width }))

    const numberColumns = new Map<number, Set<number>>()
    for (const table of model.tables) {
      const columns = new Set<number>()
      table.columns.forEach((column, index) => { if (column.kind === 'number') columns.add(index) })
      for (let row = table.headerRow + 1; row <= table.headerRow + table.rowCount; row++) numberColumns.set(row, columns)
    }

    model.rows.forEach((values, rowIndex) => {
      const row = sheet.getRow(rowIndex + 1)
      values.forEach((value, columnIndex) => {
        if (value === '') return
        const numeric = numberColumns.get(rowIndex)?.has(columnIndex) && /^-?\d{1,9}$/.test(value)
        row.getCell(columnIndex + 1).value = numeric ? Number(value) : value
      })
    })

    styleBanner(sheet, model, width)
    if (logo !== null) sheet.addImage(logo, { tl: { col: 0.2, row: 0.25 }, ext: { width: 56, height: 56 }, editAs: 'absolute' })

    if (model.name === OVERVIEW_SHEET) {
      styleOverview(sheet, model)
    } else {
      for (const table of model.tables) styleTable(sheet, table.headerRow, table.columns, table.rowCount)
      styleSections(sheet, model, width)
      const main = model.tables[0]
      if (model.freezeRow !== null && main && main.rowCount > 0) {
        sheet.autoFilter = {
          from: { row: main.headerRow + 1, column: 1 },
          to: { row: main.headerRow + 1 + main.rowCount, column: main.columns.length },
        }
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer as ArrayBuffer)
}
