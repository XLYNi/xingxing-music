/*
 * 落雪音源 · 引擎运行时
 *
 * 每个引擎独立一个 utilityProcess、独立 broken/crashes 状态。子进程在 Node
 * Permission Model 下只读应用目录，不接触用户文件；主进程只通过消息端口调用。
 */
const path = require('path')
const { getEngineConfig } = require('./engines.cjs')
const { assertScriptIntegrity, ensureEngineFile, ensureSecondaryScript, warmup } = require('./engine-install.cjs')

// 本文件在 electron/lx/ 下，worker 与权限根仍以 electron/ 为基准。
const electronRoot = path.dirname(__dirname)

// ---------- 沙箱宿主环境 ----------
// 每个引擎独立一个 utilityProcess、独立的 broken / crashes 状态；一个引擎坏了不影响另一个。
/**
 * 主引擎与自定义引擎共用的运行时字段；两者完整配置不同，但子进程只依赖这些。
 * @typedef {{
 *   id: string,
 *   label: string,
 *   version?: string,
 *   file: string,
 *   path: string,
 *   sha256: string,
 *   role?: string,
 *   enabled: boolean,
 *   platforms?: string[],
 *   allowedHosts?: string[],
 *   maxCrashes?: number,
 *   bundledPath?: string,
 *   sourceUrl?: string,
 *   [key: string]: unknown
 * }} EngineRuntimeConfig
 * @typedef {{ ok: boolean, data?: unknown, msg?: string }} EngineCallResult
 * @typedef {{
 *   id: string,
 *   platforms: string[],
 *   sources: Record<string, unknown>,
 *   call: (source: string, action: string, info: Record<string, unknown>) => Promise<EngineCallResult>
 * }} EngineHandle
 * @typedef {{ resolve: (value: EngineCallResult) => void, reject: (reason: unknown) => void, timer: NodeJS.Timeout }} PendingCall
 * @typedef {{ promise: Promise<EngineHandle>|null, child: import('electron').UtilityProcess|null, broken: boolean, crashes: number }} EngineState
 */
/** @type {Map<string, EngineState>} */
const engineStates = new Map()
const ISOLATED_MAX_CRASHES = 3
/**
 * @param {string} id
 * @returns {EngineState}
 */
function getEngineState(id) {
  let state = engineStates.get(id)
  if (!state) {
    state = { promise: null, child: null, broken: false, crashes: 0 }
    engineStates.set(id, state)
  }
  return state
}

/*
 * 替换脚本后必须丢掉旧子进程；等它真正退出再重新初始化，避免旧 process 的 exit
 * 回调把新引擎的 state.promise 清掉。
 */
/**
 * @param {string} id
 */
function resetEngine(id) {
  const state = getEngineState(id)
  const child = state.child
  state.promise = null
  state.broken = false
  state.crashes = 0
  if (!child) {
    state.child = null
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    let done = false
    /** @type {NodeJS.Timeout|null} */
    let forceTimer = null
    /** @type {NodeJS.Timeout|null} */
    let finalTimer = null
    const finish = () => {
      if (done) return
      done = true
      if (forceTimer) clearTimeout(forceTimer)
      if (finalTimer) clearTimeout(finalTimer)
      if (state.child === child) state.child = null
      resolve(undefined)
    }
    try {
      child.once('exit', finish)
      child.kill()
    } catch {
      finish()
      return
    }
    // 先给正常退出 1s；仍不退出就强杀，并最多再等 2s。
    // 1s 后直接 resolve 不够：旧 child 可能还活着，与新引擎并存。
    forceTimer = setTimeout(() => {
      try {
        // Electron utilityProcess.kill() 本身就是强制终止，不接受 signal 参数。
        child.kill()
      } catch {}
    }, 1000)
    finalTimer = setTimeout(finish, 3000)
  })
}

/*
 * 子进程只接收本进程构造的权限参数，不继承外部 NODE_OPTIONS。
 * 否则调用方环境里的 --require/--import 会绕过这里的权限模型。
 */
/**
 * @param {string[]} readRoots
 */
function buildEngineNodeOptions(readRoots) {
  return [
    '--permission',
    ...readRoots.filter(Boolean).map(/** @type {(p: string) => string} */ ((p) => `--allow-fs-read="${p}"`)),
  ].join(' ')
}

// 只透传运行必需的 OS 基础变量；token、代理凭据等用户/CI 环境变量一律不进入第三方脚本子进程。
const ENGINE_ENV_ALLOWLIST = [
  'SystemRoot',
  'WINDIR',
  'SystemDrive',
  'ComSpec',
  'PATHEXT',
  'PATH',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'LC_ALL',
  'TZ',
  'XINGXING_LX_DEBUG',
]

/**
 * @param {NodeJS.ProcessEnv} [sourceEnv]
 * @param {string} [nodeOptions]
 * @returns {Record<string, string>}
 */
function buildEngineEnv(sourceEnv = process.env, nodeOptions) {
  /** @type {Record<string, string>} */
  const env = {}
  for (const key of ENGINE_ENV_ALLOWLIST) {
    const value = sourceEnv?.[key]
    if (typeof value === 'string') env[key] = value
  }
  if (nodeOptions !== undefined) env.NODE_OPTIONS = nodeOptions
  return env
}

/*
 * 把第三方音源脚本放进 Electron utilityProcess 跑。子进程没有主进程的窗口/IPC 权限；即便脚本被替换，最坏也只影响这个子进程。初始化失败或连续崩溃到上限后只停用该引擎，不再退回主进程
 * vm（vm 不是安全边界）。
 */
/**
 * @param {string} scriptText
 * @param {EngineRuntimeConfig} config
 * @param {EngineState} state
 * @returns {Promise<EngineHandle>}
 */
function createIsolatedEngine(scriptText, config, state) {
  return new Promise((resolve, reject) => {
    let child
    try {
      const { utilityProcess } = require('electron')
      // utilityProcess 的 vm 不是安全边界；这里再叠一层 Node Permission Model：子进程只允许读应用安装目录（加载自身模块），不能读写用户文件、不能起子进程。
      // 注意：Electron 会过滤 execArgv 里的 --permission，实测只有子进程 env 的
      // NODE_OPTIONS 生效；因此打包时不能关闭 enableNodeOptionsEnvironmentVariable。
      const appPath = require('electron').app?.getAppPath?.() || electronRoot
      const readRoots = [...new Set([appPath, electronRoot])]
      // 打包态 Electron 还需要从 app.asar 的外层 resources 读取运行时资源；开发态不再把项目父目录整棵放开。
      if (/\.asar(?:[\\/]|$)/i.test(appPath)) readRoots.push(path.dirname(appPath))
      const nodeOptions = buildEngineNodeOptions(readRoots)
      child = utilityProcess.fork(path.join(electronRoot, 'lx-engine-worker.cjs'), [], {
        serviceName: 'lx-engine-' + config.id,
        env: buildEngineEnv(process.env, nodeOptions),
      })
      state.child = child
    } catch (err) {
      reject(err)
      return
    }
    let ready = false
    let gotResult = false
    let initFailed = false
    let seq = 0
    let dead = false
    const pending = new Map()
    /** @type {(error: unknown) => void} */
    const failPending = (error) => {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(error)
      }
      pending.clear()
    }
    const initTimer = setTimeout(() => {
      if (ready) return
      dead = true
      state.broken = true
      try {
        child.kill()
      } catch {}
      reject(new Error(`${config.label} 子进程初始化超时`))
    }, 30000)
    child.on('message', (raw) => {
      /** @type {{ type?: string, msg?: string, platforms?: unknown, sources?: unknown, id?: unknown, ok?: unknown, data?: unknown }} */
      const msg = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {}
      if (!msg.type) return
      if (msg.type === 'debug') {
        if (process.env.XINGXING_LX_DEBUG === '1') {
          console.info('[lx-engine:' + config.id + ']', msg.msg)
        }
        return
      }
      if (msg.type === 'ready') {
        if (ready) return
        ready = true
        clearTimeout(initTimer)
        resolve({
          id: config.id,
          platforms: Array.isArray(msg.platforms)
            ? msg.platforms.filter((platform) => typeof platform === 'string')
            : [],
          sources:
            msg.sources && typeof msg.sources === 'object' && !Array.isArray(msg.sources)
              ? /** @type {Record<string, unknown>} */ (msg.sources)
              : {},
          /**
           * @param {string} source
           * @param {string} action
           * @param {Record<string, unknown>} info
           * @returns {Promise<EngineCallResult>}
           */
          call(source, action, info) {
            return new Promise((res, rej) => {
              if (dead) {
                rej(new Error('音源子进程已退出'))
                return
              }
              const id = ++seq
              const timer = setTimeout(() => {
                if (pending.delete(id)) res({ ok: false, msg: '音源调用超时（30s）' })
              }, 30000)
              pending.set(id, { resolve: res, reject: rej, timer })
              try {
                child.postMessage({ type: 'call', id, source, action, info })
              } catch (err) {
                clearTimeout(timer)
                pending.delete(id)
                rej(err)
              }
            })
          },
        })
        return
      }
      if (msg.type === 'init-error') {
        dead = true
        initFailed = true
        clearTimeout(initTimer)
        state.broken = true
        reject(new Error(typeof msg.msg === 'string' ? msg.msg : '音源子进程初始化失败'))
        return
      }
      if (msg.type === 'result') {
        gotResult = true
        state.crashes = 0
        const id = Number(msg.id)
        const entry = pending.get(id)
        if (!entry) return
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.resolve({
          ok: Boolean(msg.ok),
          data: msg.data,
          msg: typeof msg.msg === 'string' ? msg.msg : undefined,
        })
      }
    })
    child.on('exit', () => {
      dead = true
      if (state.child === child) state.child = null
      clearTimeout(initTimer)
      state.promise = null
      // 成功回过一次结果后再退出，视为正常生命周期；否则累计失败，到阈值才停用该引擎。
      if (!initFailed) {
        if (ready && gotResult) state.crashes = 0
        else state.crashes += 1
        if (state.crashes >= (config.maxCrashes || ISOLATED_MAX_CRASHES)) state.broken = true
      }
      if (!ready) reject(new Error(`${config.label} 子进程启动后退出`))
      failPending(new Error('音源子进程已退出'))
    })
    try {
      child.postMessage({
        type: 'init',
        script: scriptText,
        expectedSha256: config.sha256,
        filename: config.file,
        label: config.label,
        allowedHosts: config.allowedHosts || [],
      })
    } catch (err) {
      dead = true
      clearTimeout(initTimer)
      reject(err)
    }
  })
}

/**
 * @param {unknown} input
 * @returns {EngineRuntimeConfig|null}
 */
function resolveEngineConfig(input) {
  if (input && typeof input === 'object') return /** @type {EngineRuntimeConfig} */ (input)
  return getEngineConfig(input)
}

/**
 * @param {string|EngineRuntimeConfig} [input]
 * @returns {Promise<EngineHandle>}
 */
function getEngine(input = 'ccnet') {
  const config = resolveEngineConfig(input)
  if (!config) return Promise.reject(new Error('未知音源引擎'))
  if (!config.enabled) return Promise.reject(new Error(`音源引擎 ${config.label} 未启用`))
  const state = getEngineState(config.id)
  if (state.broken) {
    return Promise.reject(
      new Error(`${config.label} 已停止加载（连续崩溃或内核校验失败；不自动降级到主进程 vm）`),
    )
  }
  if (!state.promise) {
    state.promise = ensureEngineFile(config)
      .then(() => assertScriptIntegrity(config))
      .then((scriptBuf) => {
        if (state.broken) {
          throw new Error(`${config.label} 已停止加载（连续崩溃或内核校验失败）`)
        }
        // 只读一次脚本，校验用的字节与交给子进程执行的字节是同一份，不再让子进程按路径二次读取，避免校验后文件被替换的 TOCTOU 窗口。
        return createIsolatedEngine(scriptBuf.toString('utf8'), config, state)
      })
      .catch((err) => {
        state.promise = null
        throw err
      })
  }
  return state.promise
}

module.exports = {
  buildEngineEnv,
  buildEngineNodeOptions,
  ensureSecondaryScript,
  getEngine,
  resetEngine,
  warmup,
}
