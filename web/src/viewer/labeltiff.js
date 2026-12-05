// Write a 3D label image as an ImageJ-calibrated TIFF (one page per z slice, uncompressed, little-endian).
// Fiji, napari (tifffile), QuPath, MorphoLibJ and the viewer itself read the voxel size and unit from it.
// uint16 when every label fits (<= 65535), else uint32 (Fiji then opens it through Bio-Formats).

/** labels: Int32Array [z][y][x]; shape [Z, Y, X]; voxel / origin [z, y, x] in µm (or `unit`) */
export function labelTiff(labels, [Z, Y, X], voxel, origin = [0, 0, 0], unit = 'micron') {
  let max = 0; for (let i = 0; i < labels.length; i++) if (labels[i] > max) max = labels[i];
  const bits = max <= 65535 ? 16 : 32, bpp = bits / 8, plane = Y * X * bpp;
  const desc = [`ImageJ=1.11a`, `images=${Z}`, `slices=${Z}`, `unit=${unit}`, `spacing=${voxel[0]}`, `loop=false`, `min=0`, `max=${max}`,
    `xorigin=${-origin[2] / voxel[2]}`, `yorigin=${-origin[1] / voxel[1]}`, `zorigin=${-origin[0] / voxel[0]}`].join('\n') + '\n\0';
  const descB = new TextEncoder().encode(desc);
  const rat = (pxPerUnit) => { let den = 1e6, num = Math.round(pxPerUnit * den); while (num > 0xffffffff) { den = Math.round(den / 10); num = Math.round(pxPerUnit * den); } return [num, den]; };
  const NT = 14, ifdSize = (n) => 2 + n * 12 + 4; // first page has the description; others NT - 1 tags
  const pad = (n) => n + (n & 1);
  const oDesc = 8, oRes = pad(oDesc + descB.length), oData = Math.ceil((oRes + 16) / 8) * 8, oIfd = oData + plane * Z; // pixel data 8-byte aligned (typed-array views)
  const total = oIfd + ifdSize(NT) + (Z - 1) * ifdSize(NT - 1);
  const buf = new ArrayBuffer(total), dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, oIfd, true);
  u8.set(descB, oDesc);
  const [xn, xd] = rat(1 / voxel[2]), [yn, yd] = rat(1 / voxel[1]);
  dv.setUint32(oRes, xn, true); dv.setUint32(oRes + 4, xd, true); dv.setUint32(oRes + 8, yn, true); dv.setUint32(oRes + 12, yd, true);
  const out = bits === 16 ? new Uint16Array(buf, oData, Y * X * Z) : new Uint32Array(buf, oData, Y * X * Z);
  for (let i = 0; i < labels.length; i++) out[i] = labels[i];
  let p = oIfd;
  for (let z = 0; z < Z; z++) {
    const first = z === 0, tags = [
      [256, 4, 1, X], [257, 4, 1, Y], [258, 3, 1, bits], [259, 3, 1, 1], [262, 3, 1, 1],
      ...(first ? [[270, 2, descB.length, oDesc]] : []),
      [273, 4, 1, oData + z * plane], [277, 3, 1, 1], [278, 4, 1, Y], [279, 4, 1, plane],
      [282, 5, 1, oRes], [283, 5, 1, oRes + 8], [296, 3, 1, 1], [339, 3, 1, 1],
    ];
    dv.setUint16(p, tags.length, true); p += 2;
    for (const [tag, type, count, val] of tags) {
      dv.setUint16(p, tag, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true);
      if (type === 3) dv.setUint16(p + 8, val, true); else dv.setUint32(p + 8, val, true);
      p += 12;
    }
    dv.setUint32(p, z < Z - 1 ? p + 4 : 0, true); p += 4;
  }
  return { blob: new Blob([buf], { type: 'image/tiff' }), bits, max };
}
