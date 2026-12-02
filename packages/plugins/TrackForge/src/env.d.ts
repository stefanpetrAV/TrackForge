/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}

declare module 'pdfjs-dist/legacy/build/pdf.js' {
  export const GlobalWorkerOptions: { workerSrc: string }
  export function getDocument(source: { data: Uint8Array; isEvalSupported?: boolean }): {
    promise: Promise<{
      numPages: number
      getPage(page: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>
      destroy(): Promise<void>
    }>
  }
}
