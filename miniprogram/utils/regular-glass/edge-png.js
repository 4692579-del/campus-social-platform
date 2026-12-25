// Indexed PNG for WeChat clients without OffscreenCanvas.toDataURL.
// The optical layer is neutral, with long runs of the same alpha along
// straight edges. Use a single fixed-Huffman DEFLATE block, distance 1.
function write32(out, n) {
  out.push(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

function chunk(out, type, data) {
  write32(out, data.length);
  let crc = -1;
  function add(byte) {
    out.push(byte);
    crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  }
  for (let i = 0; i < 4; i++) add(type.charCodeAt(i));
  for (let i = 0; i < data.length; i++) add(data[i]);
  write32(out, ~crc);
}

const lengths = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
function compress(data) {
  const out = [120, 1];
  let buffer = 3, count = 3;
  function bits(value, n) {
    buffer |= value << count;
    count += n;
    while (count >= 8) { out.push(buffer & 255); count -= 8; buffer >>>= 8; }
  }
  function symbol(n) {
    const code = n < 144 ? n + 48 : n < 256 ? n + 256 : n < 280 ? n - 256 : n - 88;
    const size = n < 144 ? 8 : n < 256 ? 9 : n < 280 ? 7 : 8;
    for (let i = size - 1; i >= 0; i--) bits((code >>> i) & 1, 1);
  }
  let a = 1, b = 0;
  for (let i = 0; i < data.length;) {
    const byte = data[i];
    let run = 1;
    if (byte === data[i - 1]) {
      while (run < 258 && data[i + run] === byte) run++;
    }
    if (run < 3) {
      run = 1;
      symbol(byte);
    } else {
      let index = 0;
      while (lengths[index + 1] <= run) index++;
      symbol(257 + index);
      if (index >= 8 && index < 28) bits(run - lengths[index], (index >> 2) - 1);
      bits(0, 5);
    }
    b = (b + run * a + byte * run * (run + 1) / 2) % 65521;
    a = (a + byte * run) % 65521;
    i += run;
  }
  symbol(256);
  if (count) out.push(buffer);
  write32(out, b * 65536 + a);
  return out;
}

function edgePng({ width, height, bytes }) {
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  const header = [], palette = [], alpha = [];
  write32(header, width);
  write32(header, height);
  header.push(8, 3, 0, 0, 0);
  chunk(png, 'IHDR', header);
  for (let i = 0; i < 256; i++) {
    const color = i < 112 ? 0 : 255;
    palette.push(color, color, color);
    alpha.push(i < 112 ? i : Math.round((i - 112) * 192 / 143));
  }
  chunk(png, 'PLTE', palette);
  chunk(png, 'tRNS', alpha);
  const data = new Uint8Array((width + 1) * height);
  let offset = 0;
  for (let y = 0; y < height; y++) {
    offset++;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, opacity = bytes[i + 3];
      data[offset++] = bytes[i] > 127 ? 112 + Math.min(143, Math.round(opacity * 143 / 192)) : Math.min(111, opacity);
    }
  }
  chunk(png, 'IDAT', compress(data));
  chunk(png, 'IEND', []);
  return new Uint8Array(png).buffer;
}

module.exports = { edgePng };
