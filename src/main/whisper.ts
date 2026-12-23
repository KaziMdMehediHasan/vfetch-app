/**
 * whisper.cpp on this machine. Windows: the engine (a pinned GitHub release of ggml-org/whisper.cpp)
 * is fetched on first use into `<userData>/bin/whisper`. macOS: upstream publishes no CLI binary, so
 * the app ships a universal whisper-cli in its Resources (built by scripts/build-whisper-mac.sh).
 * The ggml models come from the project's Hugging Face mirror. Transcription runs fully offline.
 */
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { binDir, downloadFile, findFile, fmtBytes, ignoreSystemTools, shippedWhisper, unzip, which, writeManifest } from './binaries'
import { WHISPER_TAG } from './binaries-util'
import type { WhisperModel } from '@shared/types'

const isWin = process.platform === 'win32'

// The tag is pinned (binaries-util.ts) so a new upstream build can't change the CLI under us.
export { WHISPER_TAG }
export const WHISPER_ASSET = 'whisper-blas-bin-x64.zip'
const WHISPER_ZIP = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/${WHISPER_ASSET}`

export const MODEL_INFO: Record<WhisperModel, { file: string; label: string; mb: number }> = {
  tiny: { file: 'ggml-tiny.bin', label: 'Fastest', mb: 75 },
  base: { file: 'ggml-base.bin', label: 'Balanced', mb: 142 },
  small: { file: 'ggml-small.bin', label: 'Accurate', mb: 466 }
}
const modelUrl = (m: WhisperModel): string => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_INFO[m].file}`

export const whisperDir = (): string => path.join(binDir(), 'whisper')
export const modelsDir = (): string => path.join(whisperDir(), 'models')

export type Report = (phase: string, percent: number) => void

/** The CLI if it is already here: shipped or downloaded copy first, then one on PATH (brew/apt). */
export async function whisperCliPath(): Promise<string | null> {
  const shipped = shippedWhisper()
  if (shipped) return shipped
  for (const name of ['whisper-cli', 'main']) {
    const p = path.join(whisperDir(), isWin ? `${name}.exe` : name)
    if (fs.existsSync(p)) return p
  }
  if (ignoreSystemTools()) return null
  return (await which('whisper-cli')) ?? null
}

/** Download and unpack the engine when missing; returns the CLI path. */
export async function ensureWhisper(report: Report): Promise<string> {
  const have = await whisperCliPath()
  if (have) return have
  if (!isWin) {
    throw new Error(
      process.platform === 'darwin'
        ? 'The transcription engine is missing from this copy of VFetch. Reinstall VFetch from the DMG.'
        : 'whisper-cli was not found. Build whisper.cpp (github.com/ggml-org/whisper.cpp) and put whisper-cli on your PATH.'
    )
  }
  const dir = whisperDir()
  fs.mkdirSync(dir, { recursive: true })
  const zip = path.join(binDir(), 'whisper.zip')
  report('Downloading whisper.cpp', 0)
  await downloadFile(WHISPER_ZIP, zip, (g, t) => report(`Downloading whisper.cpp · ${fmtBytes(g, t)}`, t ? (g / t) * 100 : 0))
  report('Unpacking whisper.cpp', 100)
  const tmp = path.join(binDir(), 'whisper-extract')
  fs.rmSync(tmp, { recursive: true, force: true })
  await unzip(zip, tmp)
  const cli = findFile(tmp, 'whisper-cli.exe') ?? findFile(tmp, 'main.exe')
  if (!cli) throw new Error('The whisper.cpp archive did not contain whisper-cli.exe')
  // The CLI needs the DLLs sitting next to it; move that whole folder.
  for (const ent of fs.readdirSync(path.dirname(cli), { withFileTypes: true })) {
    if (ent.isFile()) fs.copyFileSync(path.join(path.dirname(cli), ent.name), path.join(dir, ent.name))
  }
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.rmSync(zip, { force: true })
  const got = await whisperCliPath()
  if (!got) throw new Error('whisper-cli.exe went missing after unpacking')
  writeManifest({ whisperTag: WHISPER_TAG })
  return got
}

/** Download the chosen model when missing; returns its path. */
export async function ensureModel(model: WhisperModel, report: Report): Promise<string> {
  const info = MODEL_INFO[model]
  const dest = path.join(modelsDir(), info.file)
  try {
    if (fs.statSync(dest).size > 1_000_000) return dest
  } catch {
    /* not there yet */
  }
  fs.mkdirSync(modelsDir(), { recursive: true })
  report(`Downloading ${model} model`, 0)
  await downloadFile(modelUrl(model), dest, (g, t) => report(`Downloading ${model} model · ${fmtBytes(g, t)}`, t ? (g / t) * 100 : 0))
  return dest
}

/** Leave one core for the UI; whisper scales poorly past eight threads. */
export function whisperThreads(): number {
  return Math.max(1, Math.min(8, os.cpus().length - 1))
}

/** Which models are already on disk, for Settings. */
export function installedModels(): WhisperModel[] {
  return (Object.keys(MODEL_INFO) as WhisperModel[]).filter((m) => {
    try {
      return fs.statSync(path.join(modelsDir(), MODEL_INFO[m].file)).size > 1_000_000
    } catch {
      return false
    }
  })
}
