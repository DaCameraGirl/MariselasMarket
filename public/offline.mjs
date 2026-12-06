const name = 'mariselas-market.offline.v1';
const encode = value => btoa(Array.from(new Uint8Array(value), n => String.fromCharCode(n)).join(''));
const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
async function keyFor(password, salt) {
  const initial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 310000, salt }, initial,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt']);
}
export async function sealOffline(snapshot, password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw new Error('Use a passphrase of 12–128 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(snapshot));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(password, salt), data);
  return { salt: encode(salt), iv: encode(iv), content: encode(encrypted) };
}
export async function unsealOffline(blob, password) {
  try {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(blob.iv) },
      await keyFor(password, decode(blob.salt)), decode(blob.content));
    return JSON.parse(new TextDecoder().decode(data));
  } catch { throw new Error('This passphrase could not unlock the offline copy.'); }
}
export const hasOffline = () => { try { return Boolean(localStorage.getItem(name)); } catch { return false; } };
export const saveOffline = async (snapshot, password) => localStorage.setItem(name, JSON.stringify(await sealOffline(snapshot, password)));
export const loadOffline = password => unsealOffline(JSON.parse(localStorage.getItem(name)), password);
export const removeOffline = () => localStorage.removeItem(name);
