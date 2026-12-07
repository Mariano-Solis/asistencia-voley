export const probeRows = result => !result?.error && Array.isArray(result?.data) ? result.data : null
export const probeZero = result => probeRows(result)?.length === 0

export function identicalBytes(actual, expected) {
  return actual instanceof Uint8Array && expected instanceof Uint8Array
    && actual.length === expected.length && actual.every((byte,index) => byte === expected[index])
}

export function probeDenied(result) {
  if (!result?.error) return probeZero(result)
  const status = Number(result.status ?? result.error.status)
  return [400,401,403,404].includes(status)
}

// A delete may succeed while its response is lost. Verify the exact object in
// the current institution folder rather than treating a 400 download as proof.
export function ownObjectAbsent(listResult, path) {
  if (listResult?.error || !Array.isArray(listResult?.data)) return false
  const name = path.split('/').at(-1)
  return !listResult.data.some(item => item.name === name)
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function validForeignFixture(own, target) {
  if (!own || !target || own.institution === target.institution) return false
  if (!['institution','category','player','session'].every(field => uuid.test(target[field] || ''))) return false
  return typeof target.name === 'string' && target.name.trim().length >= 2
    && new RegExp(`^${target.institution}/${uuid.source.slice(1,-1)}[.]png$`,'i').test(target.logo || '')
}

const fixtureFields = ['institution','name','category','player','session','logo']
export function fixtureTransferText(fixture) {
  return JSON.stringify(Object.fromEntries(fixtureFields.map(field => [field,fixture[field]])))
}

export function parseForeignFixture(text, own) {
  if (typeof text !== 'string' || text.length > 2000) throw new Error('La ficha de ensayo es demasiado larga o inválida.')
  let parsed
  try { parsed = JSON.parse(text) } catch { throw new Error('Pegá la ficha completa del otro club.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('La ficha de ensayo es inválida.')
  const target = Object.fromEntries(fixtureFields.map(field => [field,parsed[field]]))
  if (!validForeignFixture(own,target)) throw new Error('La ficha no corresponde a otro club o tiene datos incompletos.')
  return target
}
