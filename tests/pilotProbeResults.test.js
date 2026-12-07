import test from 'node:test'
import assert from 'node:assert/strict'
import { identicalBytes,ownObjectAbsent,probeDenied,probeZero,validForeignFixture,fixtureTransferText,parseForeignFixture } from '../src/pilot/probeResults.js'

test('the browser isolation panel never counts a server failure as a RLS pass', () => {
  assert.equal(probeDenied({ data:null,error:{message:'server failure'},status:500 }),false)
  assert.equal(probeDenied({ data:null,error:{message:'network failure'} }),false)
  assert.equal(probeZero({ data:null,error:{message:'server failure'},status:500 }),false)
  assert.equal(probeDenied({ data:[{id:'foreign'}],error:null,status:200 }),false)
  assert.equal(probeDenied({ data:[],error:null,status:200 }),true)
  assert.equal(probeDenied({ data:null,error:{message:'forbidden'},status:403 }),true)
  assert.equal(probeDenied({ data:null,error:{message:'missing',status:404} }),true)
})

test('cleanup checks the exact own object after a deletion response is lost', () => {
  const path='10000000-0000-4000-8000-000000000001/logo.png'
  assert.equal(ownObjectAbsent({data:[],error:null},path),true)
  assert.equal(ownObjectAbsent({data:[{name:'other-logo.png'}],error:null},path),true)
  assert.equal(ownObjectAbsent({data:[{name:'logo.png'}],error:null},path),false)
  assert.equal(ownObjectAbsent({data:null,error:{message:'unavailable'}},path),false)
})

test('the browser isolation probe compares private file bytes, not only file size', () => {
  assert.equal(identicalBytes(new Uint8Array([1,2,3]),new Uint8Array([1,2,3])),true)
  assert.equal(identicalBytes(new Uint8Array([1,4,3]),new Uint8Array([1,2,3])),false)
  assert.equal(identicalBytes(new Uint8Array([1,2]),new Uint8Array([1,2,3])),false)
})

test('the browser probe rejects malformed or mismatched foreign fixture paths', () => {
  const institution='10000000-0000-4000-8000-000000000001'
  const target={ institution,name:'Club Ficticio B',category:'20000000-0000-4000-8000-000000000002',player:'30000000-0000-4000-8000-000000000003',session:'40000000-0000-4000-8000-000000000004',logo:`${institution}/50000000-0000-4000-8000-000000000005.png` }
  assert.equal(validForeignFixture({institution:'60000000-0000-4000-8000-000000000006'},target),true)
  assert.equal(validForeignFixture({institution},target),false)
  assert.equal(validForeignFixture({institution:'60000000-0000-4000-8000-000000000006'},{...target,player:'typo'}),false)
  assert.equal(validForeignFixture({institution:'60000000-0000-4000-8000-000000000006'},{...target,logo:`60000000-0000-4000-8000-000000000006/50000000-0000-4000-8000-000000000005.png`}),false)
  const own={institution:'60000000-0000-4000-8000-000000000006'}
  assert.deepEqual(parseForeignFixture(fixtureTransferText(target),own),target)
  assert.deepEqual(parseForeignFixture(JSON.stringify({...target,access_token:'not-for-transfer'}),own),target)
  assert.throws(() => parseForeignFixture(fixtureTransferText(target),{institution}),/otro club/)
  assert.throws(() => parseForeignFixture('{',own),/completa/)
})
