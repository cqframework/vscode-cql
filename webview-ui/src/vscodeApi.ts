import type { NodePositionMap, ViewportData } from '@shared/graphTransform'

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void
  getState(): unknown
  setState(state: unknown): void
}

export interface SaveLayoutMessage {
  type: 'SAVE_LAYOUT'
  positions: NodePositionMap
  viewport?: ViewportData
}

export interface OpenDefinitionMessage {
  type: 'OPEN_DEFINITION'
  canonical: string
}

type WebviewMessage = SaveLayoutMessage | OpenDefinitionMessage | { type: 'ready' | 'WARN' | 'LOG' | 'HIGHLIGHT_LINE' | 'SAVE_RESPONSE'; [key: string]: unknown }

interface VsCodeApi {
  postMessage(msg: WebviewMessage): void
  getState(): unknown
  setState(state: unknown): void
}

declare global {
  interface Window {
    __vscode__?: VsCodeApi
  }
}

let api: VsCodeApi | undefined

export function getVsCodeApi(): VsCodeApi {
  if (api) return api
  if (window.__vscode__) {
    api = window.__vscode__
    return api
  }
  api = acquireVsCodeApi()
  window.__vscode__ = api
  return api
}
