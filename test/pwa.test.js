import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createECDH, randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {openDB} from '../local-db.js'
import {backend} from '../backend.js'
import {createIdentity,openRequest,signDecision} from '../sdk/device.js'
import {deliver} from '../push.js'
import worker from '../worker.mjs'
const origin='https://qauth.example'
function keyPair(){
 const k=createECDH('prime256v1')
 k.generateKeys()
 return {publicKey:k.getPublicKey().toString('base64url'),privateKey:k.getPrivateKey().toString('hex').padStart(64,'0')}
}
const signing=keyPair(),recv=keyPair()
const subscription={endpoint:'https://web.push.apple.com/test',keys:{auth:randomBytes(16).toString('base64url'),p256dh:recv.publicKey}}
const env={DB:openDB(),VAPID_SUBJECT:origin,VAPID_PUBLIC_KEY:signing.publicKey,VAPID_PRIVATE_KEY:Buffer.from(signing.privateKey,'hex').toString('base64url')}
test('Web Push VAPID signature, encrypted payload and no arbitrary destinations',async()=>{
 let sent=0
 const transport=async(url,options)=>{
  assert.equal(url,subscription.endpoint)
  assert.match(options.headers.authorization,/^vapid t=/)
  assert.equal(options.headers['content-encoding'],'aes128gcm')
  assert.equal(options.redirect,'error')
  assert(!Buffer.from(options.body).includes('approval'))
  sent++
  return new Response(null,{status:201})
 }
 assert.equal((await deliver(subscription,'approval',env,transport)).accepted,true)
 for(const endpoint of ['http://web.push.apple.com/test','https://other.example/','https://fcm.googleapis.com.invalid/']){
  await assert.rejects(deliver({...subscription,endpoint},'test',env,transport))
 }
 assert.equal(sent,1)
})
test('one push per browser request, persistent challenge and one-time session',async()=>{
 const device=createIdentity(),alerts=[]
 const api=(path,p)=>backend(env,origin,path,p,'local',async(s,kind)=>{alerts.push(kind);return {accepted:true}})
 const init=await api('new',{keys:device.publicKeys,subscription})
 const browser=await api('start',{pair:init.pair})
 await assert.rejects(api('start',{pair:init.pair}))
 assert.deepEqual(alerts,['approval'])
 const msg=await api('poll',{access:init.access})
 const c=await openRequest(msg.envelope,device.privateKeys,init.binding)
 const reply=signDecision(c,'approve',device.privateKeys)
 const responses=await Promise.allSettled([1,2].map(()=>api('finish',{access:init.access,reply})))
 assert.equal(responses.filter(r=>r.status==='fulfilled').length,1)
 assert.equal((await api('status',browser)).status,'approved')
 await assert.rejects(api('status',browser))
})
test('Worker routes, manifest, API origin and no private VAPID material',async()=>{
 for(const url of ['/','/sw.js','/app.js','/app.webmanifest','/about.html','/about.css','/beta.html','/privacy.html','/icon-192.png','/icon-512.png','/demo','/developers']){
 const res=await worker.fetch(new Request(origin+url),env)
 assert.equal(res.status,200)
 if(url==='/app.webmanifest')assert.equal((await res.json()).display,'standalone')
 }
 const post=async from=>worker.fetch(new Request(origin+'/api/push-key',{headers:{Origin:from,'Content-Type':'application/json'},method:'POST',body:'{}'}),env)
 assert.equal((await post('https://another.example')).status,403)
 assert.deepEqual(await (await post(origin)).json(),{publicKey:env.VAPID_PUBLIC_KEY})
})
test('service worker push and tap only open the approval screen',async()=>{
 let shown,opened,done
 const callbacks={}
 const self={location:new URL(origin),addEventListener:(k,v)=>callbacks[k]=v,registration:{showNotification:(title,opts)=>shown={title,opts}},clients:{matchAll:async()=>[],openWindow:async path=>opened=path}}
 vm.runInNewContext(readFileSync('dist/sw.js','utf8'),{self,URL})
 callbacks.push({data:{json:()=>({kind:'approval',account:'never-show',url:'https://other.example'})},waitUntil:p=>done=p})
 await done
 assert(!JSON.stringify(shown).includes('never-show'))
 callbacks.notificationclick({notification:{close(){},data:shown.opts.data},waitUntil:p=>done=p})
 await done
 assert.equal(opened,'/#approvals')
})
