// Bytes turned to text at a time: more would overflow the call's arguments.
const CHUNK = 0x8000

/** `file` as an extension message can carry it (JSON): `{ name, type, base64 }`. */
export async function packFile (file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return { name: file.name, type: file.type, base64: btoa(binary) }
}

/** The file `packFile` packed. */
export function unpackFile ({ name, type, base64 }) {
  return new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type })
}
