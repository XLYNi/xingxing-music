/*
 * 音源引擎覆盖项的离线签名校验。目的：engine-state.json 里的 version/sha256 只能来自持有私钥的发布流程，不能由同用户进程或上游页面自行“算一个哈希”后写进来。签名对象是固定的
 * {id, version, sha256} 规范化 JSON；公钥随包分发，私钥不进仓库。
 */
const crypto = require('crypto')

const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA13YcZq/V9x/QPUZIz2gF1rQHfYMrZwBTADFYTxhgRDQ=
-----END PUBLIC KEY-----`

/**
 * @typedef {{ id?: string, version?: string, sha256?: string, signature?: string }} EngineEntry
 */

/** @param {EngineEntry} entry */
function canonicalPayload(entry) {
  return JSON.stringify({
    id: String(entry?.id || ''),
    version: String(entry?.version || '').trim(),
    sha256: String(entry?.sha256 || '').trim().toLowerCase(),
  })
}

/** @param {EngineEntry} entry */
function verifyEngineSignature(entry) {
  const signature = String(entry?.signature || '').trim()
  if (!signature) return false
  let sig
  try {
    sig = Buffer.from(signature, 'base64')
  } catch {
    return false
  }
  // Ed25519 签名固定 64 字节；长度不对直接拒绝，避免把任意 base64 交给 verify。
  if (sig.length !== 64) return false
  try {
    return crypto.verify(null, Buffer.from(canonicalPayload(entry), 'utf8'), PUBLIC_KEY, sig)
  } catch {
    return false
  }
}

/** @param {EngineEntry} entry @param {string} privateKeyPem */
function signEngineEntry(entry, privateKeyPem) {
  const sig = crypto.sign(null, Buffer.from(canonicalPayload(entry), 'utf8'), privateKeyPem)
  return sig.toString('base64')
}

module.exports = { PUBLIC_KEY, canonicalPayload, verifyEngineSignature, signEngineEntry }
