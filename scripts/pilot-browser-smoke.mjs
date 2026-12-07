// UI-only browser journey. Every Supabase response below is mocked; this is
// NOT a JWT/RLS/Storage test and never uses an actual account or password.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { PILOT_AUTH_ORIGIN } from '../src/pilot/authRedirect.js'

const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) }
catch {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw new Error('Install Playwright to run the browser smoke test')
  ;({ chromium } = require(`${process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES}/playwright`))
}

const origin = 'https://savptjiwzaypisayulwp.supabase.co'
const parity = process.env.PILOT_BROWSER_PARITY === '1'
const advanced = process.env.PILOT_BROWSER_ADVANCED === '1'
const port = Number(process.env.PILOT_TEST_PORT || 4176)
assert(Number.isInteger(port) && port >= 1024 && port <= 65535,'Choose a non-privileged local test port')
const club = '10000000-0000-4000-8000-000000000001'
const userId = '20000000-0000-4000-8000-000000000002'
const user = { id:userId, email:'admin@example.test', aud:'authenticated', role:'authenticated', app_metadata:{provider:'email',providers:['email']}, user_metadata:{}, created_at:new Date().toISOString() }
const token = `${Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')}.${Buffer.from(JSON.stringify({sub:userId,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')}.mock-signature`
let role = 'super_admin'
let playerReadOutage = false
let accountSuspended = false
let licenseExpired = false
const store = {
  categories:[], players:[], player_private_details:[], professor_category_permissions:[], training_sessions:[], attendance:[],
  institution_memberships:[{institution_id:club,role:'super_admin',status:'active'}],
  institutions:[{id:club,slug:'jnn',name:'Junín Vóley JNN',status:'active',primary_color:'#194b77',logo_path:null}],
  institution_licenses:[{institution_id:club,status:'active',expires_at:'2099-12-31T23:59:59Z'}],
}
const corsHeaders = {
  'access-control-allow-origin':'*',
  'access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer,accept-profile,content-profile',
  'access-control-allow-methods':'GET,HEAD,POST,PATCH,DELETE,OPTIONS',
}
const json = (body,status=200) => ({status,contentType:'application/json',headers:corsHeaders,body:JSON.stringify(body)})
function filtered(table,url) {
  return store[table].filter(row => [...url.searchParams].every(([key,value]) =>
    ['select','order','limit'].includes(key) || !value.startsWith('eq.') || String(row[key]) === value.slice(3)))
}
function respondRest(method, table, url, request) {
  if (!Object.hasOwn(store,table)) return json({message:'Unknown table'},404)
  if (method === 'GET') return json(filtered(table,url))
  if (method === 'HEAD') {
    const count = filtered(table,url).length
    return {status:200,headers:{...corsHeaders,'content-range':`*/${count}`,'access-control-expose-headers':'content-range'},body:''}
  }
  const input = JSON.parse(request.postData() || '{}')
  const representation = (request.headers().prefer || '').includes('return=representation')
  const singular = (request.headers().accept || '').includes('application/vnd.pgrst.object+json')
  if (method === 'POST') {
    const upsert = (request.headers().prefer || '').includes('resolution=merge-duplicates')
    const items = (Array.isArray(input) ? input : [input]).map(row => {
      const existing = upsert && table === 'attendance' && store.attendance.find(mark =>
        mark.institution_id===row.institution_id && mark.session_id===row.session_id && mark.player_id===row.player_id)
      if (existing) return Object.assign(existing,row)
      const created={id:randomUUID(),...(['players','categories'].includes(table) ? {active:true} : {}),...row}
      store[table].push(created)
      return created
    })
    return json(representation ? items : [],201)
  }
  if (method === 'PATCH') {
    const rows = filtered(table,url)
    rows.forEach(row => Object.assign(row,input))
    return json(representation ? (singular ? rows[0] || null : rows) : [], singular && !rows.length ? 406 : 200)
  }
  if (method === 'DELETE') {
    const rows = filtered(table,url)
    store[table] = store[table].filter(row => !rows.includes(row))
    return json(representation ? (singular ? rows[0] || null : rows) : [], singular && !rows.length ? 406 : 200)
  }
  return json({message:'Method not mocked'},405)
}

if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) {
  throw new Error(`Local test port ${port} is already in use; refusing to test another server`)
}
const originalIndex = readFileSync('dist/index.html')
const build = spawnSync(process.execPath,['scripts/build-pilot.mjs'],{
  cwd:process.cwd(),stdio:'inherit',env:{...process.env,VITE_PILOT_SUPABASE_URL:origin,VITE_PILOT_SUPABASE_ANON_KEY:'sb_publishable_local_browser_test',VITE_PILOT_PLAYER_PARITY:parity?'1':'0',VITE_PILOT_ADVANCED_ATTENDANCE:advanced?'1':'0'},
})
if (build.status !== 0) { writeFileSync('dist/index.html',originalIndex); process.exit(build.status || 1) }
const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'ignore'})
let browser
try {
  for (let i=0;i<50;i++) {
    if (server.exitCode !== null) throw new Error('Local pilot server exited before it could serve the test')
    try { if ((await fetch(`http://127.0.0.1:${port}`)).ok) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve,100))
    if (i===49) throw new Error('Local pilot server did not start')
  }
  const bundled = chromium.executablePath()
  const executablePath = process.env.PILOT_CHROMIUM_PATH || (existsSync(bundled) ? bundled : existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : bundled)
  browser = await chromium.launch({headless:true,executablePath,args:['--no-sandbox']})
  for (const viewport of advanced ? [{width:390,height:844,role:'super_admin',scenario:'advanced'}] : parity ? [{width:390,height:844,role:'super_admin',scenario:'parity'},{width:390,height:844,role:'professor',scenario:'parity-professor'}] : [{width:390,height:844,role:'super_admin'},
    {width:1280,height:800,role:'super_admin'}, {width:390,height:844,role:'professor'},
    {width:390,height:844,role:'super_admin',scenario:'loading'},
    {width:390,height:844,role:'super_admin',scenario:'read-outage'},
    {width:390,height:844,role:'super_admin',scenario:'suspension'}]) {
    role = viewport.role
    accountSuspended = false
    licenseExpired = false
    store.institution_memberships[0].role = role
    for (const table of ['categories','players','player_private_details','professor_category_permissions','training_sessions','attendance']) store[table] = []
    if (viewport.scenario === 'loading') {
      const categoryId=randomUUID()
      store.categories.push({id:categoryId,institution_id:club,name:'Sub16 Piloto',active:true})
      store.players.push({id:randomUUID(),institution_id:club,category_id:categoryId,full_name:'Jugador de prueba JNN',active:true})
    }
    if (viewport.scenario === 'parity-professor') store.categories.push({id:randomUUID(),institution_id:club,name:'Sub 16',gender:'female',active:true})
    const context = await browser.newContext({viewport,acceptDownloads:true})
    const page = await context.newPage()
    const errors=[]
    const unexpected=[]
    const calls=[]
    const emailRedirects=[]
    page.on('pageerror',error => errors.push(error.message))
    await page.route(`${origin}/**`,async route => {
      const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method()
      let response
      if (method==='OPTIONS') response={status:204,headers:corsHeaders,body:''}
      else if (path==='/auth/v1/token' && method==='POST') response=json({access_token:token,refresh_token:'mock-refresh',token_type:'bearer',expires_in:3600,user})
      else if (['/auth/v1/otp','/auth/v1/recover'].includes(path) && method==='POST') {
        emailRedirects.push(url.searchParams.get('redirect_to'))
        response=json({})
      }
      else if (path==='/auth/v1/user') response=json(user)
      else if (path==='/auth/v1/logout') response=json({})
      else if (path==='/rest/v1/rpc/pilot_is_owner') response=json(false)
      else if (path==='/rest/v1/rpc/pilot_account_status') response=json([{institution_id:club,institution_name:'Junín Vóley JNN',role,membership_status:accountSuspended?'suspended':'active',institution_status:'active',license_status:'active',expires_at:licenseExpired?'2020-01-01T00:00:00Z':'2099-12-31T23:59:59Z'}])
      else if (path==='/rest/v1/rpc/pilot_list_professors') response=json([])
      else if (path==='/rest/v1/rpc/pilot_save_attendance' && advanced) {
        const input=JSON.parse(request.postData() || '{}')
        const current=store.training_sessions.find(row=>row.institution_id===input.p_institution && row.category_id===input.p_category && row.session_date===input.p_date && row.activity_type===input.p_type)
        if ((current?.revision || 0)!==input.p_expected_revision) response=json({message:'La asistencia cambió. Actualizá antes de guardar'},409)
        else {
          const session=current || {id:randomUUID(),institution_id:club,category_id:input.p_category,session_date:input.p_date,activity_type:input.p_type,revision:0}
          if (!current) store.training_sessions.push(session)
          Object.assign(session,{opponent:input.p_opponent,event_location:input.p_location,observation:input.p_observation,revision:session.revision+1})
          store.attendance=store.attendance.filter(row=>row.session_id!==session.id)
          store.attendance.push(...input.p_marks.map(row=>({...row,institution_id:club,session_id:session.id})))
          response=json([{session_id:session.id,revision:session.revision}])
        }
      }
      else if (path==='/rest/v1/rpc/pilot_save_player') {
        const input=JSON.parse(request.postData() || '{}')
        const id=input.p_player || randomUUID()
        const values={id,institution_id:input.p_institution,category_id:input.p_category,
          full_name:`${input.p_last.toLocaleUpperCase('es-AR')} ${input.p_first}`,category_override:input.p_override,active:true}
        const old=store.players.find(p=>p.id===id)
        if (old) Object.assign(old,values); else store.players.push(values)
        store.player_private_details=store.player_private_details.filter(row=>row.player_id!==id)
        store.player_private_details.push({institution_id:input.p_institution,player_id:id,first_name:input.p_first,last_name:input.p_last,
          sex:input.p_sex,dni:input.p_dni,birth_date:input.p_birth,team:input.p_team})
        response=json(id)
      }
      else if (path.startsWith('/storage/v1/object/pilot-player-photos/') && method==='POST') response=json({Key:path})
      else if (path.startsWith('/storage/v1/object/sign/pilot-player-photos/') && method==='POST') response=json({signedURL:'/object/sign/pilot-player-photos/mock.webp?token=mock'})
      else if (playerReadOutage && path==='/rest/v1/players' && method==='GET') {
        response = json({message:'Temporary simulated read outage'},503)
      }
      else if (viewport.scenario === 'loading' && path==='/rest/v1/categories' && method==='GET') {
        await new Promise(resolve => setTimeout(resolve,800))
        response=respondRest(method,'categories',url,request)
      }
      else if (path.startsWith('/rest/v1/')) response=respondRest(method,path.split('/')[3],url,request)
      else { unexpected.push(`${method} ${path}`); response=json({message:'Unexpected mocked endpoint'},404) }
      calls.push(`${method} ${path} => ${response.status}`)
      await route.fulfill(response)
    })
    await page.goto(`http://127.0.0.1:${port}/`)
    await page.getByRole('heading',{name:'Ingresar'}).waitFor()
    if (viewport.width === 390 && role === 'super_admin' && !viewport.scenario) {
      const magic=page.locator('form').filter({has:page.getByRole('heading',{name:'Acceso por correo'})})
      await magic.getByLabel('Correo').fill('admin@example.test')
      await magic.getByRole('button',{name:'Enviar enlace de acceso'}).click()
      await page.getByRole('status').getByText(/Revisá tu correo/).waitFor()
      const recover=page.locator('form').filter({has:page.getByRole('heading',{name:'Recuperar acceso'})})
      await recover.getByLabel('Correo').fill('admin@example.test')
      await recover.getByRole('button',{name:'Enviar enlace'}).click()
      await page.getByRole('status').getByText(/Si la cuenta existe/).waitFor()
      assert.deepEqual(emailRedirects,[`${PILOT_AUTH_ORIGIN}/`,`${PILOT_AUTH_ORIGIN}/`], 'Auth emails must use the stable protected alias')
    }
    const login=page.locator('form').filter({has:page.getByRole('heading',{name:'Ingresar'})})
    await login.getByLabel('Correo').fill('admin@example.test')
    await login.getByLabel('Contraseña').fill('clave-ficticia')
    await login.getByRole('button',{name:'Iniciar sesión'}).click()
    if (viewport.scenario === 'loading') {
      await page.getByRole('heading',{name:'Datos del club'}).waitFor()
      await page.getByRole('status').getByText(/Cargando categorías, jugadores y asistencia/).waitFor()
    }
    try { await page.getByRole('heading',{name:'Asistencia'}).waitFor({timeout:10000}) }
    catch (error) {
      // The account and all endpoints here are fictitious. Never print actual
      // auth headers, token bodies or user-input passwords in CI diagnostics.
      console.error('Mock journey stopped at:',(await page.locator('body').innerText()).slice(0,1500))
      console.error('Mock calls:',calls,'Unexpected mock endpoints:',unexpected,'Page errors:',errors)
      throw error
    }
    if (viewport.scenario === 'loading') {
      await page.getByLabel('Categoría').selectOption(store.categories[0].id)
      await page.getByRole('button',{name:'Jugadores'}).click()
      await page.getByText('Jugador de prueba JNN').waitFor()
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked delayed club load keeps attendance hidden until categories arrive (no real JWT)')
      continue
    }
    if (role === 'super_admin' && !viewport.scenario) {
      await page.getByRole('button',{name:'Pizarra',exact:true}).click()
      await page.getByRole('button',{name:'Abrir pizarra táctica'}).click()
      await page.getByRole('dialog',{name:'Pizarra Rápida'}).waitFor()
      await page.locator('[title="Rotar Una Posición Reglamentaria"]').click()
      await page.waitForFunction(() => {
        const key=Object.keys(localStorage).find(item => item.startsWith('voley-commercial-board:'))
        return key && JSON.parse(localStorage.getItem(key)).tokens.find(token => token.id === 'home-1').slot === 6
      })
      await page.locator('[title="Guardar Esta Pizarra"]').click()
      await page.getByPlaceholder('Ej.: Defensa Pelota Alta 4').fill('Rotación ensayo')
      await page.getByRole('button',{name:'Guardar Actual'}).click()
      assert.equal(await page.evaluate(() => {
        const key=Object.keys(localStorage).find(item => item.startsWith('voley-commercial-board-presets:'))
        return key && JSON.parse(localStorage.getItem(key))[0]?.name
      }),'Rotación ensayo')
      await page.getByRole('dialog',{name:'Pizarras Guardadas'}).getByRole('button',{name:'Cerrar'}).click()
      assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('mgsm-quick-tactical-board'))),false)
      assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('voley-commercial-board:'))),true)
      await page.getByRole('dialog',{name:'Pizarra Rápida'}).getByRole('button',{name:'Volver',exact:true}).click()
      await page.getByRole('dialog',{name:'Pizarra Rápida'}).waitFor({state:'hidden'})
      await page.reload()
      await page.getByRole('button',{name:'Pizarra',exact:true}).click()
      await page.getByRole('button',{name:'Abrir pizarra táctica'}).click()
      assert.equal(await page.evaluate(() => {
        const key=Object.keys(localStorage).find(item => item.startsWith('voley-commercial-board:'))
        return key && JSON.parse(localStorage.getItem(key)).tokens.find(token => token.id === 'home-1').slot
      }),6)
      await page.getByRole('dialog',{name:'Pizarra Rápida'}).getByRole('button',{name:'Volver',exact:true}).click()
    }

    if (viewport.scenario === 'advanced') {
      await page.getByRole('button',{name:'Categorías'}).click()
      await page.getByLabel('Nombre',{exact:true}).fill('Sub 16')
      await page.getByRole('button',{name:'Agregar categoría'}).click()
      await page.getByRole('button',{name:'Jugadores'}).click()
      await page.getByLabel('Nombre completo').fill('Jugadora ensayo')
      await page.getByLabel('Categoría').first().selectOption(store.categories[0].id)
      await page.getByRole('button',{name:'Agregar jugador'}).click()
      await page.getByRole('button',{name:'Asistencia'}).click()
      await page.getByLabel('Categoría').first().selectOption(store.categories[0].id)
      await page.getByLabel('Actividad').selectOption('match')
      await page.getByLabel('Rival').fill('Rival ficticio')
      await page.getByRole('button',{name:'Presente'}).click()
      await page.getByRole('button',{name:'Guardar jornada',exact:true}).click()
      await page.getByRole('status').getByText(/Jornada guardada/).waitFor()
      assert.equal(store.training_sessions[0].activity_type,'match')
      assert.equal(store.attendance[0].status,'present')
      await page.getByRole('button',{name:'Tarde'}).click()
      page.once('dialog',dialog=>dialog.accept())
      await page.getByRole('button',{name:'Guardar cambios de la jornada'}).click()
      await page.getByRole('status').getByText(/Jornada guardada/).waitFor()
      assert.equal(store.attendance[0].status,'late')
      await page.getByRole('button',{name:'Historial'}).click()
      await page.getByLabel('Actividad').selectOption('match')
      await page.getByText(/Partido · 0 presentes \/ 1 registrados/).waitFor()
      await page.getByLabel('Resumen de los resultados visibles').getByText('1 jornada · 1 registro').waitFor()
      await page.getByLabel('Resumen de los resultados visibles').getByText('1 · 100%').waitFor()
      const downloadPromise=page.waitForEvent('download')
      await page.getByRole('button',{name:'Exportar CSV (1)'}).click()
      const download=await downloadPromise
      const csv=await (await import('node:fs/promises')).readFile(await download.path(),'utf8')
      assert.match(csv,/"Actividad";"Jugador";"Estado"/)
      assert.match(csv,/"Partido";"Jugadora ensayo";"Tarde"/)
      await page.getByLabel('Categoría').selectOption(store.categories[0].id)
      await page.getByLabel('Desde').fill(store.training_sessions[0].session_date)
      await page.getByLabel('Hasta').fill(store.training_sessions[0].session_date)
      const workbookPromise=page.waitForEvent('download')
      await page.getByRole('button',{name:'Descargar informe XLSX'}).click()
      const workbook=await workbookPromise
      const bytes=await (await import('node:fs/promises')).readFile(await workbook.path())
      assert.equal(bytes.subarray(0,2).toString(),'PK')
      assert.match(workbook.suggestedFilename(),/informe-asistencia-junin-voley-jnn/)
      assert.deepEqual(errors,[])
      assert.deepEqual(unexpected,[])
      await context.close()
      console.log('PASS mocked advanced attendance activity and atomic edit 390x844 (no real JWT)')
      continue
    }
    if (viewport.scenario === 'parity') {
      await page.getByRole('button',{name:'Categorías'}).click()
      await page.getByLabel('Nombre',{exact:true}).first().fill('Sub 16')
      await page.getByLabel('Rama').first().selectOption('female')
      await page.getByRole('button',{name:'Agregar categoría'}).click()
      await page.getByText(/Sub 16 · Femenina · Activa/).waitFor()
      await page.getByRole('button',{name:'Editar'}).click()
      await page.getByLabel('Activa').uncheck()
      await page.getByRole('button',{name:'Guardar cambios'}).click()
      await page.getByText(/Sub 16 · Femenina · Inactiva/).waitFor()
      await page.getByRole('button',{name:'Editar'}).click()
      await page.getByLabel('Activa').check()
      await page.getByRole('button',{name:'Guardar cambios'}).click()
      await page.getByRole('button',{name:'Jugadores'}).click()
      await page.getByLabel('Nombre',{exact:true}).fill('Ana María')
      await page.getByLabel('Apellido').fill('Pérez')
      await page.getByLabel('Rama').selectOption('female')
      await page.getByLabel('DNI opcional').fill('12345678')
      await page.getByLabel('Fecha de nacimiento').fill('2010-11-22')
      await page.getByRole('button',{name:'Sugerir categoría por edad'}).click()
      assert.equal(await page.getByLabel('Categoría').first().inputValue(),store.categories[0].id)
      await page.getByRole('button',{name:'Agregar jugador'}).click()
      await page.getByText(/PÉREZ Ana María · Sub 16/).waitFor()
      await page.getByRole('button',{name:'Editar'}).click()
      const png = await page.evaluate(async () => {
        const canvas=document.createElement('canvas'); canvas.width=canvas.height=64
        canvas.getContext('2d').fillRect(0,0,64,64)
        const blob=await new Promise(resolve => canvas.toBlob(resolve,'image/png'))
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      })
      await page.getByLabel('Foto del jugador').setInputFiles({name:'ensayo.png',mimeType:'image/png',buffer:Buffer.from(png)})
      await page.getByRole('button',{name:'Guardar foto privada'}).click()
      await page.getByRole('status').getByText(/Foto privada guardada/).waitFor()
      assert.match(store.players[0].photo_path,new RegExp(`^${club}/${store.players[0].id}/[0-9a-f-]+\\.webp$`))
      const playerDownloadPromise=page.waitForEvent('download')
      await page.getByRole('button',{name:'Exportar jugadores CSV (1)'}).click()
      const playerDownload=await playerDownloadPromise
      const csv=await (await import('node:fs/promises')).readFile(await playerDownload.path(),'utf8')
      assert.match(csv,/"12345678";"2010-11-22";"Femenina"/)
      const xlsxPromise=page.waitForEvent('download')
      await page.getByRole('button',{name:'Resumen por categoría XLSX (1)'}).click()
      const xlsx=await xlsxPromise
      assert.match(xlsx.suggestedFilename(),/resumen-jugadores-.*\.xlsx$/)
      assert.equal((await (await import('node:fs/promises')).readFile(await xlsx.path())).readUInt32LE(0),0x04034b50)
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked parity journey 390x844 (no Auth JWT, RLS or physical Android)')
      continue
    }

    if (viewport.scenario === 'parity-professor') {
      assert.equal(await page.getByRole('button',{name:'Jugadores'}).count(),0)
      store.professor_category_permissions.push({institution_id:club,user_id:userId,category_id:store.categories[0].id,can_view:true,can_edit:true,can_attendance:true})
      await page.getByRole('button',{name:'Actualizar'}).click()
      await page.getByRole('button',{name:'Jugadores'}).waitFor()
      await page.getByRole('button',{name:'Jugadores'}).click()
      assert.equal(await page.getByLabel('DNI opcional').count(),0,'Professor cannot read or edit private details')
      await page.getByLabel('Nombre completo').fill('Jugador del profesor')
      await page.getByLabel('Categoría').first().selectOption(store.categories[0].id)
      await page.getByRole('button',{name:'Agregar jugador'}).click()
      await page.getByText(/Jugador del profesor · Sub 16/).waitFor()
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked scoped professor journey 390x844')
      continue
    }

    if (role === 'professor') {
      assert.equal(await page.getByRole('button',{name:'Profesores'}).count(),0)
      await page.getByRole('button',{name:'Categorías'}).click()
      assert.equal(await page.getByRole('button',{name:'Agregar categoría'}).count(),0)
      await page.getByRole('button',{name:'Identidad'}).click()
      await page.getByText('La identidad de Junín Vóley JNN la configura el administrador del club.').waitFor()
      assert.equal(await page.getByRole('button',{name:'6. Confirmar y guardar'}).count(),0)
      await page.getByRole('button',{name:'Cerrar sesión'}).click()
      await page.getByRole('heading',{name:'Ingresar'}).waitFor()
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked professor navigation 390x844')
      continue
    }

    if (viewport.scenario === 'suspension') {
      await page.getByRole('button',{name:'Categorías'}).click()
      accountSuspended = true
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByRole('heading',{name:'Acceso institucional no disponible'}).waitFor()
      assert.equal(await page.getByRole('button',{name:'Categorías'}).count(),0,'Suspended account must lose the club navigation')
      accountSuspended = false
      await page.getByRole('button',{name:'Comprobar nuevamente'}).click()
      await page.getByRole('button',{name:'Categorías'}).waitFor()
      licenseExpired = true
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByText('La licencia institucional está vencida.').waitFor()
      assert.equal(await page.getByRole('button',{name:'Categorías'}).count(),0,'Expired license must lose club navigation')
      licenseExpired = false
      await page.getByRole('button',{name:'Comprobar nuevamente'}).click()
      await page.getByRole('button',{name:'Categorías'}).waitFor()
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked suspension/expiration/reactivation navigation 390x844')
      continue
    }

    if (viewport.scenario === 'read-outage') {
      await page.getByRole('button',{name:'Categorías'}).click()
      await page.getByLabel('Nombre',{exact:true}).fill('Sub18 recuperación')
      await page.getByRole('button',{name:'Agregar categoría'}).click()
      await page.getByText('Sub18 recuperación').waitFor()
      await page.getByRole('button',{name:'Jugadores'}).click()
      await page.getByLabel('Nombre completo').fill('Jugador ficticio recuperación')
      await page.getByLabel('Categoría').first().selectOption(store.categories[0].id)
      playerReadOutage = true
      await page.getByRole('button',{name:'Agregar jugador'}).click()
      try { await page.getByRole('status').getByText(/La operación terminó, pero no se pudieron actualizar/).waitFor({timeout:10000}) }
      catch (error) {
        console.error('Read-outage screen:',(await page.locator('body').innerText()).slice(0,1500))
        console.error('Mock calls:',calls,'Page errors:',errors)
        throw error
      }
      assert.equal(store.players.length,1,'The successful write must not be retried')
      playerReadOutage = false
      await page.getByRole('button',{name:'Actualizar'}).click()
      await page.getByText(/Jugador ficticio recuperación/).waitFor()
      assert.equal(store.players.length,1,'Manual refresh must not repeat the write')
      await page.reload()
      await page.getByRole('heading',{name:'Asistencia'}).waitFor()
      await page.getByRole('button',{name:'Jugadores'}).click()
      await page.getByText(/Jugador ficticio recuperación/).waitFor()
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS mocked saved-write/read-outage recovery 390x844')
      continue
    }

    await page.getByRole('button',{name:'Categorías'}).click()
    await page.getByLabel('Nombre',{exact:true}).first().fill(`Sub16 UI ${viewport.width}`)
    await page.getByRole('button',{name:'Agregar categoría'}).click()
    await page.getByText(`Sub16 UI ${viewport.width}`).waitFor()
    await page.getByRole('button',{name:'Editar'}).first().click()
    await page.getByLabel('Nombre',{exact:true}).last().fill(`Sub16 editada ${viewport.width}`)
    await page.getByRole('button',{name:'Guardar cambios'}).click()
    await page.getByText(`Sub16 editada ${viewport.width}`).waitFor()
    await page.getByLabel('Nombre',{exact:true}).first().fill(`Vacía UI ${viewport.width}`)
    await page.getByRole('button',{name:'Agregar categoría'}).click()
    await page.getByText(`Vacía UI ${viewport.width}`).waitFor()
    page.once('dialog',dialog => dialog.accept())
    await page.getByRole('button',{name:'Eliminar'}).last().click()
    try { await page.getByRole('status').getByText('Categoría vacía eliminada.').waitFor({timeout:4000}) }
    catch (error) {
      console.error('Category removal screen:',(await page.locator('body').innerText()).slice(0,1200))
      console.error('Recent mock calls:',calls.slice(-20),'Page errors:',errors)
      throw error
    }
    assert.equal(store.categories.length,1,'Only the empty own category is removed')

    await page.getByRole('button',{name:'Jugadores'}).click()
    await page.getByLabel('Nombre completo').first().fill(`Ángela Pérez ${viewport.width}`)
    await page.getByLabel('Categoría').first().selectOption(store.categories.at(-1).id)
    await page.getByRole('button',{name:'Agregar jugador'}).click()
    try { await page.getByRole('status').getByText('Jugador agregado.').waitFor({timeout:10000}) }
    catch (error) {
      console.error('Player add screen:',(await page.locator('body').innerText()).slice(0,1500))
      console.error('Mock calls:',calls,'Page errors:',errors)
      throw error
    }
    await page.getByText(new RegExp(`Ángela Pérez ${viewport.width}`)).waitFor()
    await page.getByLabel('Buscar jugador').fill('NO EXISTE')
    await page.getByText('No hay jugadores que coincidan con los filtros.').waitFor()
    assert.equal(await page.getByRole('button',{name:'Exportar jugadores CSV (0)'}).isEnabled(),false)
    await page.getByLabel('Buscar jugador').fill('ángela')
    const playerDownloadPromise=page.waitForEvent('download')
    await page.getByRole('button',{name:'Exportar jugadores CSV (1)'}).click()
    const playerDownload=await playerDownloadPromise
    const playerCsv=await (await import('node:fs/promises')).readFile(await playerDownload.path(),'utf8')
    assert.match(playerCsv,new RegExp(`Ángela Pérez ${viewport.width}`))
    assert.match(playerCsv,/"Activo"/)
    const xlsxPromise=page.waitForEvent('download')
    await page.getByRole('button',{name:'Resumen por categoría XLSX (1)'}).click()
    const xlsx=await xlsxPromise
    assert.match(xlsx.suggestedFilename(),/resumen-jugadores-.*\.xlsx$/)
    assert.equal((await (await import('node:fs/promises')).readFile(await xlsx.path())).readUInt32LE(0),0x04034b50)
    assert.equal(store.players.length,1,'Export must not modify stored players')
    await page.getByRole('button',{name:'Editar'}).first().click()
    await page.getByLabel('Nombre completo').last().fill(`Ángela María Pérez ${viewport.width}`)
    await page.getByRole('button',{name:'Guardar cambios'}).click()
    await page.getByRole('status').getByText('Jugador actualizado.').waitFor()
    await page.getByText(new RegExp(`Ángela María Pérez ${viewport.width}`)).waitFor()
    await page.getByRole('button',{name:'Desactivar'}).click()
    await page.getByLabel('Estado').selectOption('inactive')
    await page.getByText(new RegExp(`Ángela María Pérez ${viewport.width}`)).waitFor()
    await page.getByRole('button',{name:'Reactivar'}).click()
    await page.getByRole('button',{name:'Categorías'}).click()
    await page.getByRole('button',{name:'Eliminar'}).first().click()
    await page.getByRole('status').getByText(/No se puede eliminar.*tiene 1 jugadores/).waitFor()
    assert.equal(store.categories.length,1,'A category with players must be preserved')

    await page.getByRole('button',{name:'Asistencia'}).click()
    await page.getByLabel('Categoría').selectOption(store.categories.at(-1).id)
    const dateInput=page.getByLabel('Fecha')
    const selectedDate=await dateInput.inputValue()
    await dateInput.fill('')
    assert.equal(await page.getByRole('button',{name:'Crear jornada'}).isEnabled(),false,'A session needs a date')
    await dateInput.fill(selectedDate)
    await page.getByRole('button',{name:'Crear jornada'}).click()
    await page.getByRole('button',{name:'Presente'}).last().click()
    await page.getByRole('button',{name:'Tarde'}).last().click()
    await page.getByRole('button',{name:'Ausente'}).last().click()
    await page.getByRole('status').getByText(/Asistencia de Ángela María Pérez.*Ausente/).waitFor()
    await page.getByRole('button',{name:'Historial'}).click()
    await page.getByLabel('Jugador').selectOption(store.players.at(-1).id)
    await page.getByRole('button',{name:/Exportar CSV \(1\)/}).waitFor()
    const downloadPromise=page.waitForEvent('download')
    await page.getByRole('button',{name:/Exportar CSV \(1\)/}).click()
    const download=await downloadPromise
    const fs=await import('node:fs/promises')
    const csv=await fs.readFile(await download.path(),'utf8')
    assert.match(csv,new RegExp(`Ángela María Pérez ${viewport.width}`))
    assert.match(csv,/"Ausente"/)
    await page.reload()
    await page.getByRole('heading',{name:'Asistencia'}).waitFor()
    await page.getByRole('button',{name:'Historial'}).click()
    await page.getByText(/0 presentes \/ 1 registrados/).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false,'Horizontal overflow')
    assert.deepEqual(errors,[])
    await page.getByRole('button',{name:'Cerrar sesión'}).click()
    await page.getByRole('heading',{name:'Ingresar'}).waitFor()
    await context.close()
    console.log(`PASS mocked browser journey ${viewport.width}x${viewport.height}`)
  }
} finally {
  await browser?.close()
  server.kill('SIGTERM')
  writeFileSync('dist/index.html',originalIndex)
}
