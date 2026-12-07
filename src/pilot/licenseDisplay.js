export function licenseDisplayStatus(license, now = Date.now()) {
  if (!license) return 'pendiente'
  if (license.status !== 'active') return license.status || 'pendiente'
  const expiry = Date.parse(license.expires_at || '')
  return Number.isFinite(expiry) && expiry > now ? 'activa' : 'vencida'
}

export function licenseCanIssueCode(license, now = Date.now()) {
  return licenseDisplayStatus(license, now) === 'activa'
}
