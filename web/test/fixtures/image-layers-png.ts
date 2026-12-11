import { zlibSync } from "fflate";

function crc(bytes: Uint8Array) {
    let value = 0xffffffff;
    for (const byte of bytes) {
        value ^= byte;
        for (let bit = 0; bit < 8; bit++) value = value >>> 1 ^ (value & 1 ? 0xedb88320 : 0);
    }
    return (value ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
    const result = new Uint8Array(data.length + 12), view = new DataView(result.buffer);
    view.setUint32(0, data.length);
    result.set(new TextEncoder().encode(type), 4); result.set(data, 8);
    view.setUint32(data.length + 8, crc(result.subarray(4, data.length + 8)));
    return result;
}

export function rgbaPng(width: number, height: number, rgba: number[]) {
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = 6;
    const pixels = new Uint8Array(height * (width * 4 + 1));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set(rgba, y * (width * 4 + 1) + 1 + x * 4);
    const chunks = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlibSync(pixels)), chunk("IEND", new Uint8Array())];
    const bytes = new Uint8Array(chunks.reduce((sum, item) => sum + item.length, 0));
    let offset = 0; for (const item of chunks) { bytes.set(item, offset); offset += item.length; }
    return bytes;
}
