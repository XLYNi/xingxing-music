/* QRC 非标准 3DES 编解码：表驱动 DES + zlib 压缩，导出 decryptQrc / encryptQrc。 */
const zlib = require("node:zlib");
const {
  KEY_1,
  KEY_2,
  KEY_3,
  S_BOXES,
  P_BOX,
  E_BOX_TABLE,
  IP_RULE,
  INV_IP_RULE,
  Mode,
  keySchedule,
} = require("./qrc-tables.cjs");
const IP_LEFT_TABLE = new Int32Array(2048);
const IP_RIGHT_TABLE = new Int32Array(2048);
const INV_IP_LEFT_TABLE = new Int32Array(2048);
const INV_IP_RIGHT_TABLE = new Int32Array(2048);
function generatePermutationTables() {
	const applyPermutation = /** @type {(input: bigint, rule: ArrayLike<number>) => bigint} */ ((input, rule) => {
		let output = 0n;
		for (let i = 0; i < 64; i++) {
			const srcBit1Based = rule[i];
			if (input >> BigInt(64 - srcBit1Based) & 1n) output |= 1n << BigInt(63 - i);
		}
		return output;
	});
	for (let bytePos = 0; bytePos < 8; bytePos++) for (let byteVal = 0; byteVal < 256; byteVal++) {
		const permuted = applyPermutation(BigInt(byteVal) << BigInt(56 - bytePos * 8), IP_RULE);
		const idx = bytePos << 8 | byteVal;
		IP_LEFT_TABLE[idx] = Number(permuted >> 32n & 4294967295n);
		IP_RIGHT_TABLE[idx] = Number(permuted & 4294967295n);
	}
	for (let blockPos = 0; blockPos < 8; blockPos++) for (let blockVal = 0; blockVal < 256; blockVal++) {
		const permuted = applyPermutation(BigInt(blockVal) << BigInt(56 - blockPos * 8), INV_IP_RULE);
		const idx = blockPos << 8 | blockVal;
		INV_IP_LEFT_TABLE[idx] = Number(permuted >> 32n & 4294967295n);
		INV_IP_RIGHT_TABLE[idx] = Number(permuted & 4294967295n);
	}
}
generatePermutationTables();
/** 计算 DES S-盒的查找索引。
 * @param {number} a
*/
function calculateSboxIndex(a) {
	return a & 32 | (a & 31) >> 1 | (a & 1) << 4;
}
/** 对一个 32 位整数应用非标准的 P 盒置换规则。
 * @param {number} input
*/
function applyQqPboxPermutation(input) {
	let output = 0;
	for (let i = 0; i < 32; i++) {
		const sourceBit1Based = P_BOX[i];
		const destBitMask = 1 << 31 - i;
		if ((input & 1 << 32 - sourceBit1Based) !== 0) output |= destBitMask;
	}
	return output;
}
const SP_TABLE = new Int32Array(512);
/** 生成 S-P 盒合并查找表以提高性能。 */
function generateSpTables() {
	for (let sBoxIdx = 0; sBoxIdx < 8; sBoxIdx++) for (let sBoxInput = 0; sBoxInput < 64; sBoxInput++) {
		const sBoxIndex = calculateSboxIndex(sBoxInput);
		const prePBoxVal = S_BOXES[sBoxIdx][sBoxIndex] << 28 - sBoxIdx * 4;
		SP_TABLE[sBoxIdx << 6 | sBoxInput] = applyQqPboxPermutation(prePBoxVal);
	}
}
generateSpTables();
const EBOX_HIGH_TABLE = new Int32Array(1024);
const EBOX_LOW_TABLE = new Int32Array(1024);
function generateEBoxTables() {
	for (let chunkIdx = 0; chunkIdx < 4; chunkIdx++) {
		const shiftIn32 = (3 - chunkIdx) * 8;
		for (let byteVal = 0; byteVal < 256; byteVal++) {
			let high24 = 0;
			let low24 = 0;
			const input = byteVal << shiftIn32;
			for (let i = 0; i < 24; i++) if (input >>> 32 - E_BOX_TABLE[i] & 1) high24 |= 1 << 23 - i;
			for (let i = 24; i < 48; i++) if (input >>> 32 - E_BOX_TABLE[i] & 1) low24 |= 1 << 47 - i;
			const tableIdx = chunkIdx << 8 | byteVal;
			EBOX_HIGH_TABLE[tableIdx] = high24;
			EBOX_LOW_TABLE[tableIdx] = low24;
		}
	}
}
generateEBoxTables();
/** DES 的 F 函数。  * @param {number} state
 * @param {number} keyHigh24
 * @param {number} keyLow24
*/
function fFunction(state, keyHigh24, keyLow24) {
	const b0 = state >>> 24 & 255;
	const b1 = state >>> 16 & 255;
	const b2 = state >>> 8 & 255;
	const b3 = state & 255;
	const eboxHigh24 = EBOX_HIGH_TABLE[b0] | EBOX_HIGH_TABLE[256 | b1] | EBOX_HIGH_TABLE[512 | b2] | EBOX_HIGH_TABLE[768 | b3];
	const eboxLow24 = EBOX_LOW_TABLE[b0] | EBOX_LOW_TABLE[256 | b1] | EBOX_LOW_TABLE[512 | b2] | EBOX_LOW_TABLE[768 | b3];
	const xorHigh24 = eboxHigh24 ^ keyHigh24;
	const xorLow24 = eboxLow24 ^ keyLow24;
	return SP_TABLE[xorHigh24 >>> 18 & 63] | SP_TABLE[64 | xorHigh24 >>> 12 & 63] | SP_TABLE[128 | xorHigh24 >>> 6 & 63] | SP_TABLE[192 | xorHigh24 & 63] | SP_TABLE[256 | xorLow24 >>> 18 & 63] | SP_TABLE[320 | xorLow24 >>> 12 & 63] | SP_TABLE[384 | xorLow24 >>> 6 & 63] | SP_TABLE[448 | xorLow24 & 63];
}
/**
 * DES 加密/解密单个64位数据块。@param input 8字节的输入数据块 (明文或密文)。@param output 8字节的可变切片，用于存储输出数据块 (密文或明文)。@param
 * keySchedule 一个包含16个轮密钥的向量的引用，每个轮密钥是6字节。
  * @param {Uint8Array} input
 * @param {Uint8Array} output
 * @param {Int32Array} keySchedule
*/
function desCrypt(input, output, keySchedule) {
	let left = 0;
	let right = 0;
	for (let i = 0; i < 8; i++) {
		const idx = i << 8 | input[i];
		left |= IP_LEFT_TABLE[idx];
		right |= IP_RIGHT_TABLE[idx];
	}
	for (let i = 0; i < 15; i++) {
		const temp = right;
		right = (left ^ fFunction(right, keySchedule[i * 2], keySchedule[i * 2 + 1])) >>> 0;
		left = temp;
	}
	left = (left ^ fFunction(right, keySchedule[30], keySchedule[31])) >>> 0;
	let outLeft = 0;
	let outRight = 0;
	for (let i = 0; i < 4; i++) {
		const idxL = i << 8 | left >>> 24 - i * 8 & 255;
		outLeft |= INV_IP_LEFT_TABLE[idxL];
		outRight |= INV_IP_RIGHT_TABLE[idxL];
		const idxR = i + 4 << 8 | right >>> 24 - i * 8 & 255;
		outLeft |= INV_IP_LEFT_TABLE[idxR];
		outRight |= INV_IP_RIGHT_TABLE[idxR];
	}
	output[0] = outLeft >>> 24 & 255;
	output[1] = outLeft >>> 16 & 255;
	output[2] = outLeft >>> 8 & 255;
	output[3] = outLeft & 255;
	output[4] = outRight >>> 24 & 255;
	output[5] = outRight >>> 16 & 255;
	output[6] = outRight >>> 8 & 255;
	output[7] = outRight & 255;
}
//#endregion
//#region src/utils.ts
/**
 * @module utils
 * @description
 * 包含一些工具函数。
 */
/** 将十六进制字符串转换为 Uint8Array。  * @param {string} hex
*/
function hexToUint8Array(hex) {
	const raw = String(hex || "")
	// 先校验长度与字符合法性，Buffer.from 会静默截断非法 hex。
	if (raw.length % 2 !== 0) throw new Error("无效的十六进制字符串: 长度必须是偶数")
	if (!/^[0-9a-fA-F]*$/.test(raw)) throw new Error("无效的十六进制字符串: 含非 hex 字符")
	if (typeof Buffer !== "undefined") return Buffer.from(raw, "hex")
	const bytes = new Uint8Array(raw.length / 2);
	for (let i = 0; i < raw.length; i += 2) bytes[i / 2] = parseInt(raw.substring(i, i + 2), 16);
	return bytes;
}
/** 将 Uint8Array 转换为十六进制字符串。  * @param {Uint8Array} bytes
*/
function uint8ArrayToHex(bytes) {
	if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("hex");
	return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}
//#endregion
//#region src/qrc_codec.ts
/**
 * @module qrc-codec
 * @description
 * 此模块是加密与解密 QRC 歌词的核心。提供了两个主要的公共函数：`decryptQrc` 和 `encryptQrc`。非标准 3DES 算法实现由 `custom_des` 模块提供。
 */
const DES_BLOCK_SIZE = 8;
/** 非标准 3DES 编解码器 */
var QqMusicCodec = class {
	encryptSchedule;
	decryptSchedule;
	constructor() {
		this.decryptSchedule = [
			keySchedule(KEY_3, Mode.Decrypt),
			keySchedule(KEY_2, Mode.Encrypt),
			keySchedule(KEY_1, Mode.Decrypt)
		];
		this.encryptSchedule = [
			keySchedule(KEY_1, Mode.Encrypt),
			keySchedule(KEY_2, Mode.Decrypt),
			keySchedule(KEY_3, Mode.Encrypt)
		];
	}
	/** 解密一个8字节的数据块。  * @param {Uint8Array} input
 * @param {Uint8Array} output
*/
	decryptBlock(input, output) {
		const temp1 = new Uint8Array(8);
		const temp2 = new Uint8Array(8);
		desCrypt(input, temp1, this.decryptSchedule[0]);
		desCrypt(temp1, temp2, this.decryptSchedule[1]);
		desCrypt(temp2, output, this.decryptSchedule[2]);
	}
	/** 加密一个8字节的数据块。  * @param {Uint8Array} input
 * @param {Uint8Array} output
*/
	encryptBlock(input, output) {
		const temp1 = new Uint8Array(8);
		const temp2 = new Uint8Array(8);
		desCrypt(input, temp1, this.encryptSchedule[0]);
		desCrypt(temp1, temp2, this.encryptSchedule[1]);
		desCrypt(temp2, output, this.encryptSchedule[2]);
	}
};
const CODEC = new QqMusicCodec();
/**
 * 使用零字节对数据进行填充。QQ音乐使用的填充方案是零填充。@param data 需要填充的字节数据
 * @param blockSize 块大小，对于DES来说是8
  * @param {Uint8Array} data
 * @param {number} blockSize
*/
function zeroPad(data, blockSize) {
	const paddingLen = (blockSize - data.length % blockSize) % blockSize;
	if (paddingLen === 0) return data;
	const paddedData = new Uint8Array(data.length + paddingLen);
	paddedData.set(data, 0);
	return paddedData;
}
/** 使用 Zlib 解压缩字节数据。同时会尝试移除头部的 UTF-8 BOM (0xEF 0xBB 0xBF)。  * @param {Uint8Array} data
*/
function decompress(data) {
	const decompressed = zlib.inflateSync(data, { maxOutputLength: 32 * 1024 * 1024 });
	if (decompressed.length >= 3 && decompressed[0] === 239 && decompressed[1] === 187 && decompressed[2] === 191) return decompressed.slice(3);
	return decompressed;
}
/**
 * 解密十六进制字符串格式的 Qrc 歌词数据
 * 解密后可去头尾 XML 数据后通过调用 `parseQrc` 解析歌词行
 * @param hexData 十六进制格式的字符串，代表被加密的歌词数据
 * @returns 被解密出来的歌词字符串，是前后有 XML 混合的 QRC 歌词
  * @param {string} encryptedHexString
*/
function decryptQrc(encryptedHexString) {
	const encryptedBytes = hexToUint8Array(encryptedHexString);
	if (encryptedBytes.length % DES_BLOCK_SIZE !== 0) throw new Error(`加密数据长度不是${DES_BLOCK_SIZE}的倍数`);
	const decryptedData = new Uint8Array(encryptedBytes.length);
	for (let i = 0; i < encryptedBytes.length; i += DES_BLOCK_SIZE) {
		const chunk = encryptedBytes.subarray(i, i + DES_BLOCK_SIZE);
		const outChunk = decryptedData.subarray(i, i + DES_BLOCK_SIZE);
		CODEC.decryptBlock(chunk, outChunk);
	}
	const decompressedBytes = decompress(decryptedData);
	// 保持 fatal 解码。QRC 规范是 UTF-8，出现非法字节说明密钥错/数据损坏
	// 静默替换成 U+FFFD 会让"解密失败"看起来像"歌词乱码"，反而掩盖真实错误。
	return new TextDecoder("utf-8", { fatal: true }).decode(decompressedBytes);
}
/**
 * 对明文执行加密操作。@param plaintext 明文字符串
 * @returns 十六进制格式的字符串，代表被加密的歌词数据
  * @param {string} plaintext
*/
function encryptQrc(plaintext) {
	const paddedData = zeroPad(zlib.deflateSync(new TextEncoder().encode(plaintext)), DES_BLOCK_SIZE);
	const encryptedData = new Uint8Array(paddedData.length);
	for (let i = 0; i < paddedData.length; i += DES_BLOCK_SIZE) {
		const chunk = paddedData.subarray(i, i + DES_BLOCK_SIZE);
		const outChunk = encryptedData.subarray(i, i + DES_BLOCK_SIZE);
		CODEC.encryptBlock(chunk, outChunk);
	}
	return uint8ArrayToHex(encryptedData);
}
//#endregion
exports.decryptQrc = decryptQrc;
exports.encryptQrc = encryptQrc;

//# sourceMappingURL=qrc_codec.cjs.map
//# sourceMappingURL=qrc_codec.cjs.map