/**
 * Reads an ESRI shapefile set from a .zip in the browser - no libraries: the zip is read with the browser's own
 * DecompressionStream, .shp polygons and .dbf attributes are parsed here, and UTM coordinates (from the .prj) are
 * converted to WGS84 lat/lng. Used to upload the city GIS base map (Parcel and Buildings layers).
 */

export interface ZipEntry {
  name: string;
  size: number;
  read: () => Promise<Uint8Array>;
}

/** The files of a zip (no zip64; the GIS base map is well under 4 GB). */
export async function readZip(file: Blob): Promise<ZipEntry[]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This is not a zip file.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("The zip file is damaged.");
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    out.push({
      name,
      size,
      read: async () => {
        const lNameLen = dv.getUint16(localOff + 26, true);
        const lExtraLen = dv.getUint16(localOff + 28, true);
        const start = localOff + 30 + lNameLen + lExtraLen;
        const data = buf.subarray(start, start + compSize);
        if (method === 0) return data;
        if (method !== 8) throw new Error(`${name}: unsupported compression in the zip.`);
        const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
    });
  }
  return out;
}

/** Polygons of a .shp file, one entry per record (null shapes give []), each a list of rings of [x, y]. */
export function parseShpPolygons(bytes: Uint8Array): [number, number][][][] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error("Not a .shp file.");
  const type = dv.getInt32(32, true);
  if (![5, 15, 25].includes(type)) throw new Error("This layer is not a polygon layer.");
  const fileLen = dv.getInt32(24, false) * 2;
  const out: [number, number][][][] = [];
  let p = 100;
  while (p + 8 <= Math.min(fileLen, bytes.length)) {
    const contentLen = dv.getInt32(p + 4, false) * 2;
    const r = p + 8;
    const st = dv.getInt32(r, true);
    if (st === 0) out.push([]);
    else {
      const numParts = dv.getInt32(r + 36, true);
      const numPoints = dv.getInt32(r + 40, true);
      const partsAt = r + 44;
      const ptsAt = partsAt + numParts * 4;
      const rings: [number, number][][] = [];
      for (let i = 0; i < numParts; i++) {
        const from = dv.getInt32(partsAt + i * 4, true);
        const to = i + 1 < numParts ? dv.getInt32(partsAt + (i + 1) * 4, true) : numPoints;
        const ring: [number, number][] = [];
        for (let k = from; k < to; k++) ring.push([dv.getFloat64(ptsAt + k * 16, true), dv.getFloat64(ptsAt + k * 16 + 8, true)]);
        rings.push(ring);
      }
      out.push(rings);
    }
    p = r + contentLen;
  }
  return out;
}

export type DbfValue = string | number | null;

/** Attribute rows of a .dbf file (text read as UTF-8 unless the .cpg says otherwise). */
export function parseDbf(bytes: Uint8Array, encoding = "utf-8"): Record<string, DbfValue>[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numRecords = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  let dec: TextDecoder;
  try {
    dec = new TextDecoder(encoding);
  } catch {
    dec = new TextDecoder("utf-8");
  }
  const fields: { name: string; type: string; len: number; off: number }[] = [];
  let off = 1;
  for (let p = 32; p < headerLen - 1 && bytes[p] !== 0x0d; p += 32) {
    let end = p;
    while (end < p + 11 && bytes[end] !== 0) end++;
    const name = new TextDecoder("ascii").decode(bytes.subarray(p, end)).trim();
    const type = String.fromCharCode(bytes[p + 11] ?? 67);
    const len = bytes[p + 16] ?? 0;
    fields.push({ name, type, len, off });
    off += len;
  }
  const rows: Record<string, DbfValue>[] = [];
  for (let i = 0; i < numRecords; i++) {
    const r = headerLen + i * recordLen;
    if (r + recordLen > bytes.length) break;
    const row: Record<string, DbfValue> = {};
    for (const f of fields) {
      const raw = dec
        .decode(bytes.subarray(r + f.off, r + f.off + f.len))
        .replace(/\0/g, "")
        .trim();
      if (f.type === "N" || f.type === "F") {
        const v = raw === "" ? NaN : Number(raw);
        row[f.name] = Number.isFinite(v) ? v : null;
      } else if (f.type === "D") row[f.name] = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : null;
      else row[f.name] = raw === "" ? null : raw;
    }
    rows.push(row);
  }
  return rows;
}

export type Projection = { kind: "utm"; zone: number; north: boolean } | { kind: "latlng" };

/** What the .prj says: UTM (zone, hemisphere) on WGS84, or plain geographic lat/lng. */
export function readPrj(prj: string): Projection {
  const m = prj.match(/UTM[_ ]Zone[_ ](\d{1,2})([NS])?/i);
  if (m) return { kind: "utm", zone: Number(m[1]), north: (m[2] ?? "N").toUpperCase() === "N" };
  if (/^\s*GEOGCS/i.test(prj)) return { kind: "latlng" };
  const cm = prj.match(/Central_Meridian"?,\s*([\d.-]+)/i);
  if (/Transverse_Mercator/i.test(prj) && cm) {
    const zone = Math.round((Number(cm[1]) + 183) / 6);
    const fn = prj.match(/False_Northing"?,\s*([\d.-]+)/i);
    return { kind: "utm", zone, north: !fn || Number(fn[1]) === 0 };
  }
  throw new Error("The map projection in the .prj file is not UTM or lat/lng - export the layer in WGS84 UTM.");
}

/** WGS84 UTM easting/northing to [lat, lng] (standard inverse Transverse Mercator series, sub-millimetre at city scale). */
export function utmToLatLng(e: number, n: number, zone: number, north: boolean): [number, number] {
  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const x = e - 500000;
  const y = north ? n : n - 10000000;
  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const s = Math.sin(phi1);
  const c = Math.cos(phi1);
  const t = Math.tan(phi1);
  const n1 = a / Math.sqrt(1 - e2 * s * s);
  const t1 = t * t;
  const c1 = ep2 * c * c;
  const r1 = (a * (1 - e2)) / Math.pow(1 - e2 * s * s, 1.5);
  const d = x / (n1 * k0);
  const lat =
    phi1 -
    ((n1 * t) / r1) *
      ((d * d) / 2 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6) / 720);
  const lng0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const lng =
    lng0 + (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 + ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5) / 120) / c;
  return [(lat * 180) / Math.PI, (lng * 180) / Math.PI];
}

/** Area in square metres of planar rings (shapefile rule: clockwise outer rings, anticlockwise holes). */
export function planarAreaM2(rings: [number, number][][]): number {
  let total = 0;
  for (const r of rings) {
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      s += a[0] * b[1] - b[0] * a[1];
    }
    total += -s / 2; // clockwise gives a positive area
  }
  return Math.abs(total);
}

/** Group lat/lng rings into polygons for drawing: each outer ring with the holes after it (orientation kept from the file). */
export function ringsToPolygons(rings: [number, number][][]): [number, number][][][] {
  const out: [number, number][][][] = [];
  for (const r of rings) {
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      // x = lng, y = lat
      s += a[1] * b[0] - b[1] * a[0];
    }
    const clockwise = s < 0;
    if (clockwise || out.length === 0) out.push([r]);
    else out[out.length - 1]!.push(r);
  }
  return out;
}
