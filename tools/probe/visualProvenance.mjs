/*
 * 视觉基线来源证明：把「这组截图是在哪份源码上拍的」写进基线，并在比对时复核。
 *
 * 只记录截图指纹还不够：源码改了、截图没重拍时，旧基线仍可能和新截图“相似”，
 * 审批就变成了给旧图盖章。这里同时记录：
 * - gitHead / 工作区脏状态：方便追溯审批发生在哪个提交；
 * - sourceHash：视觉相关源码的内容哈希，比对时不一致直接判定基线过期；
 * - 每个状态的截图文件哈希：审批时确认写入基线的指纹确实来自这些 PNG。
 *
 * 默认要求工作区干净才能批准；本地迭代可用 --allow-dirty 显式放行，此时
 * sourceHash 仍然绑定当前源码，脏工作区不会被静默当成已提交状态。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const SOURCE_ROOTS = [
  'src',
  'electron/window',
  'electron/desktop-lyrics.html',
  'electron/desktop-lyrics.js',
  'electron/desktop-lyrics-render.js',
  'electron/desktop-lyrics-controls.js',
  'electron/desktop-lyrics-window.js',
  'electron/desktop-lyrics-input.js',
  'electron/desktop-lyrics-base.css',
  'electron/desktop-lyrics-panels.css',
  'tools/probe/visualFingerprint.mjs',
  'tools/probe/visualBaseline.mjs',
  'tools/probe/baseline.mjs',
  'tools/probe/baseline-helpers.mjs',
  'tools/probe/baseline-states-a.mjs',
  'tools/probe/baseline-states-b.mjs',
  'tools/probe/baseline-lyrics.mjs',
  'scripts/visual-electron.cjs',
  'index.html',
]
const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.cjs', '.mjs', '.css', '.html'])

/** @param {string} file */
export function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) out.push(full)
  }
  return out
}

/** @param {string} root @returns {string[]} */
function sourceFiles(root) {
  /** @type {string[]} */
  const files = []
  for (const relative of SOURCE_ROOTS) {
    const full = path.join(root, relative)
    if (!fs.existsSync(full)) continue
    if (fs.statSync(full).isDirectory()) files.push(...walk(full))
    else if (SOURCE_EXTENSIONS.has(path.extname(full))) files.push(full)
  }
  return [...new Set(files)].sort()
}

/**
 * 视觉相关源码的内容哈希。路径也参与哈希，新增/删除文件同样会改变结果。
 * @param {string} root
 */
export function computeSourceHash(root) {
  const hash = crypto.createHash('sha256')
  for (const file of sourceFiles(root)) {
    hash.update(path.relative(root, file).replaceAll('\\', '/'))
    hash.update('\0')
    hash.update(fs.readFileSync(file))
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** @param {string} root */
export function gitState(root) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  const status = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=no'], {
    cwd: root,
    encoding: 'utf8',
  })
  const porcelain = String(status.stdout || '').trim()
  return {
    gitHead: head.status === 0 ? String(head.stdout || '').trim() : '',
    dirty: porcelain.length > 0,
    dirtyHash: porcelain ? crypto.createHash('sha256').update(porcelain).digest('hex') : '',
    dirtyFiles: porcelain ? porcelain.split(/\r?\n/).length : 0,
  }
}

/** @param {string} root */
export function collectProvenance(root) {
  const git = gitState(root)
  return {
    gitHead: git.gitHead,
    dirty: git.dirty,
    dirtyHash: git.dirtyHash,
    dirtyFiles: git.dirtyFiles,
    sourceHash: computeSourceHash(root),
    generatedAt: new Date().toISOString(),
  }
}

/**
 * @param {{ dirty?: boolean } | null | undefined} provenance
 * @param {{ allowDirty?: boolean }} [options]
 * @returns {string[]}
 */
export function approvalProblems(provenance, options = {}) {
  /** @type {string[]} */
  const problems = []
  if (!provenance) problems.push('巡检结果缺少 provenance，无法证明截图来源')
  else if (provenance.dirty && !options.allowDirty) {
    problems.push('工作区有未提交改动，基线会绑定到不可复现的源码状态；提交后重拍，或显式加 --allow-dirty')
  }
  return problems
}

/**
 * @param {{ provenance?: Record<string, unknown> } | null | undefined} baseline
 * @param {string} root
 * @returns {string[]}
 */
export function verifyBaselineProvenance(baseline, root) {
  /** @type {string[]} */
  const failures = []
  const provenance = baseline?.provenance
  if (!provenance || typeof provenance !== 'object') {
    return ['基线缺少 provenance：请重新 test:visual:update 并用 test:visual:approve 审批']
  }
  const expected = String(provenance.sourceHash || '')
  if (!expected) failures.push('基线 provenance 缺少 sourceHash')
  else {
    const actual = computeSourceHash(root)
    if (actual !== expected) {
      failures.push(
        `基线源码哈希过期（${expected.slice(0, 12)} → ${actual.slice(0, 12)}）：视觉相关源码已改动，请重拍并重新审批`,
      )
    }
  }
  return failures
}

/**
 * 审批时核对 _probe 里的 PNG 与 baseline.json 指纹来自同一张图。
 * @param {string} outDir
 * @param {Array<{ name?: unknown, hash?: unknown }>} shots
 * @returns {string[]}
 */
export function screenshotProblems(outDir, shots) {
  /** @type {string[]} */
  const problems = []
  if (!Array.isArray(shots) || !shots.length) return ['巡检结果没有截图']
  for (const shot of shots) {
    const name = String(shot.name || '')
    const hash = String(shot.hash || '')
    if (!name || !hash) {
      problems.push(`状态 ${name || '(未命名)'} 缺少截图哈希`)
      continue
    }
    const file = path.join(outDir, `${name}.png`)
    if (!fs.existsSync(file)) {
      problems.push(`状态 ${name} 的截图文件不存在：${path.relative(process.cwd(), file)}`)
      continue
    }
    const actual = fileSha256(file).slice(0, 16)
    if (actual !== hash) {
      problems.push(`状态 ${name} 的截图哈希与本次巡检记录不一致（${hash} → ${actual}）`)
    }
  }
  return problems
}
