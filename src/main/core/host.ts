/**
 * Host abstraction: OS-level features implemented by Electron in production and stubbed in tests.
 * Services call `host.*` instead of importing electron so they stay unit-testable in plain Node.
 */
import { AppError } from './util'

export interface SystemPrinter { name: string; displayName?: string; isDefault: boolean }

export interface Host {
  pickOpenFile(opts: { title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>
  pickSaveFile(opts: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>
  pickDirectory(opts: { title?: string }): Promise<string | null>
  openExternal(url: string): Promise<void>
  openPath(path: string): Promise<void>
  /** Installed Windows printers (USB, network, Bluetooth, PDF…). */
  listSystemPrinters(): Promise<SystemPrinter[]>
  /** Silent print of an HTML document to a named system printer. */
  printHtml(html: string, opts: { printerName?: string; widthMm?: number; copies?: number }): Promise<void>
  /** Render HTML to a PDF file. */
  htmlToPdf(html: string, dest: string, opts?: { landscape?: boolean; pageSize?: 'A4' | 'A5' | 'Letter' }): Promise<void>
  /** Send raw bytes (ESC/POS) to an installed Windows printer via the spooler. */
  printRaw(printerName: string, data: Buffer): Promise<void>
  version(): string
  isPackaged(): boolean
  checkForUpdates(): Promise<{ available: boolean; version?: string; message: string }>
  installUpdate(): void
  /** Second window for customer-facing display. */
  showCustomerDisplay(show: boolean): Promise<void>
  relaunch(): void
}

const unavailable = (what: string) => async (): Promise<never> => {
  throw new AppError(`${what} is not available in this environment`, 'UNSUPPORTED')
}

export const host: Host = {
  pickOpenFile: unavailable('File dialog'),
  pickSaveFile: unavailable('File dialog'),
  pickDirectory: unavailable('Folder dialog'),
  openExternal: unavailable('Open link'),
  openPath: unavailable('Open path'),
  listSystemPrinters: async () => [],
  printHtml: unavailable('Printing'),
  htmlToPdf: unavailable('PDF export'),
  printRaw: unavailable('Raw printing'),
  version: () => '0.0.0',
  isPackaged: () => false,
  checkForUpdates: async () => ({ available: false, message: 'Updates are not available in this environment' }),
  installUpdate: () => undefined,
  showCustomerDisplay: unavailable('Customer display'),
  relaunch: () => undefined
}

export function setHost(h: Partial<Host>): void {
  Object.assign(host, h)
}
