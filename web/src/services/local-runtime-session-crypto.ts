import { canonicalize } from "json-canonicalize";

import { LocalRuntimeClientError } from "@/services/local-runtime-client-error";
import { KEY_RECORD_ID, type RuntimeBrowserKeyRecord } from "@/services/local-runtime-key-store";

export async function browserKeyId(cryptoImpl: Crypto, jwk: JsonWebKey) {
    return await sha256Base64Url(
        cryptoImpl,
        new TextEncoder().encode(
            canonicalize({
                crv: jwk.crv,
                kty: jwk.kty,
                x: jwk.x,
                y: jwk.y,
            }),
        ),
    );
}

export async function signP1363(cryptoImpl: Crypto, privateKey: CryptoKey, payload: string) {
    const signature = new Uint8Array(await cryptoImpl.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(payload)));
    if (signature.byteLength !== 64) {
        throw new LocalRuntimeClientError("signature_invalid", "浏览器签名格式不受支持");
    }
    return base64Url(signature);
}

export async function sha256Base64Url(cryptoImpl: Crypto, value: Uint8Array) {
    const bytes = new Uint8Array(value.byteLength);
    bytes.set(value);
    return base64Url(new Uint8Array(await cryptoImpl.subtle.digest("SHA-256", bytes.buffer)));
}

export function randomBase64Url(cryptoImpl: Crypto, bytes: number) {
    return base64Url(cryptoImpl.getRandomValues(new Uint8Array(bytes)));
}

export function validatePublicJwk(jwk: JsonWebKey) {
    if (
        jwk.kty !== "EC" ||
        jwk.crv !== "P-256" ||
        !/^[A-Za-z0-9_-]{43}$/.test(jwk.x ?? "") ||
        !/^[A-Za-z0-9_-]{43}$/.test(jwk.y ?? "") ||
        jwk.d !== undefined ||
        jwk.ext !== true ||
        !Array.isArray(jwk.key_ops) ||
        jwk.key_ops.length !== 1 ||
        jwk.key_ops[0] !== "verify"
    ) {
        throw new LocalRuntimeClientError("browser_key_invalid", "浏览器公钥无效");
    }
}

export function validateKeyRecord(record: RuntimeBrowserKeyRecord) {
    validatePublicJwk(record.publicKeyJwk);
    if (
        record.id !== KEY_RECORD_ID ||
        record.privateKey.type !== "private" ||
        record.privateKey.extractable ||
        record.privateKey.algorithm.name !== "ECDSA" ||
        record.privateKey.usages.length !== 1 ||
        record.privateKey.usages[0] !== "sign" ||
        !/^[A-Za-z0-9_-]{43}$/.test(record.keyId)
    ) {
        throw new LocalRuntimeClientError("browser_key_invalid", "浏览器密钥无效");
    }
}

function base64Url(value: Uint8Array) {
    let binary = "";
    for (const byte of value) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
