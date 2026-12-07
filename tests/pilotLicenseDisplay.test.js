import test from 'node:test'
import assert from 'node:assert/strict'
import { licenseDisplayStatus, licenseCanIssueCode } from '../src/pilot/licenseDisplay.js'

test('una licencia activa vencida no se presenta como válida ni ofrece emitir códigos', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  const expired = { status: 'active', expires_at: '2026-11-25T02:59:59Z' }
  assert.equal(licenseDisplayStatus(expired, now), 'vencida')
  assert.equal(licenseCanIssueCode(expired, now), false)
  assert.equal(licenseDisplayStatus({ ...expired, expires_at: '2026-12-09T02:59:59Z' }, now), 'activa')
  assert.equal(licenseCanIssueCode({ ...expired, expires_at: '2026-12-09T02:59:59Z' }, now), true)
  assert.equal(licenseDisplayStatus(null, now), 'pendiente')
  assert.equal(licenseCanIssueCode({ status: 'suspended', expires_at: '2026-12-09T02:59:59Z' }, now), false)
})
