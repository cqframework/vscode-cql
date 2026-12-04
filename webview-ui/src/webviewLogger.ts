import { getVsCodeApi } from './vscodeApi'

// Sends log messages to the extension host's output channel
export function logInfo(text: string): void {
  getVsCodeApi().postMessage({ type: 'LOG', text: `[info] ${text}` })
}

export function logWarn(text: string): void {
  getVsCodeApi().postMessage({ type: 'LOG', text: `[warn] ${text}` })
}

export function logError(text: string): void {
  getVsCodeApi().postMessage({ type: 'LOG', text: `[error] ${text}` })
}
