import {test} from 'node:test'; import assert from 'node:assert/strict'; import {makeInterface} from './proxy.mjs';
// Local test double, NOT a network or Endo implementation.
const fars=new WeakSet(), registry=new Map(), trace=[];
const Far=(_,x)=>(fars.add(x),Object.freeze(x));
const passStyleOf=x=>fars.has(x)?'remotable':x instanceof Promise?'promise':Array.isArray(x)?'copyArray':x && typeof x==='object'?'copyRecord':typeof x;
const E=x=>new Proxy(()=>{}, {get(_,k){trace.push(['send',k,x]);return (...a)=>Promise.resolve(x).then(v=>v[k](...a));},apply(_,__,a){return Promise.resolve(x).then(v=>v(...a));}});
E.resolve=Promise.resolve.bind(Promise); E.get=x=>new Proxy({}, {get(_,k){return Promise.resolve(x).then(v=>v[k]);}}); E.sendOnly=x=>new Proxy(()=>{}, {get(_,k){return (...a)=>{void E(x)[k](...a);};},apply(_,__,a){void E(x)(...a);}});
const {ref,publish,sendOnly}=makeInterface({implicit:false,E,Far,passStyleOf,harden:Object.freeze,redeem:u=>Promise.resolve(registry.get(u)),publish:x=>{const u='ocapn:test/'+registry.size;registry.set(u,x);return u;}});
test('publish, redeem, mutate',async()=>{let n=0;const c=ref({inc:()=>++n});const r=ref(await publish(c));assert.equal(await r.inc(),1);assert.equal(await r.inc(),2);});
test('pipeline dispatch before resolution',async()=>{let resolve;const p=new Promise(r=>resolve=r);const c=ref({get:()=>9});const q=ref(p).child().get();assert.equal(trace.at(-1)[1],'get');assert.ok(trace.at(-1)[2] instanceof Promise);resolve(Far('parent',{child:()=>Far('child',{get:()=>9})}));assert.equal(await q,9);});
test('chain and awaited identity',async()=>{const c=ref({get:()=>7});const root=ref({child:()=>c});assert.equal(await root.child().get(),7);assert.equal(await root.child(),c);assert.equal(await c,c);});
test('nested capability argument and result',async()=>{const c=ref({get:()=>42});const peer=ref({echo:x=>x});const result=await peer.echo({items:[c]});assert.equal(result.items[0],c);assert.equal(await result.items[0].get(),42);});
test('callable and send-only',async()=>{assert.equal(await ref(x=>x+1)(2),3);let n=0;const c=ref({inc:()=>++n});assert.equal(sendOnly(c).inc(),undefined);await Promise.resolve();assert.equal(n,1);});
test('errors',async()=>{await assert.rejects(async()=>await ref({fail(){throw Error('oops')}}).fail(),/oops/);});
const auto=makeInterface({E,Far,passStyleOf,harden:Object.freeze,implicit:true,redeem:u=>Promise.resolve(registry.get(u)),publish:x=>{const u='ocapn:test/'+registry.size;registry.set(u,x);return u;}});
test('implicit callback',async()=>{const service=auto.ref({call:cb=>cb(5)});assert.equal(await service.call(x=>x*2),10);});
test('embedded function identity',async()=>{const service=auto.ref({echo:x=>x});const reader={read:()=>8};const a=await service.echo(reader);const b=await service.echo(reader);assert.equal(a.read,b.read);assert.equal(await a.read(),8);});
test('mixed records copied',async()=>{const service=auto.ref({echo:x=>x});const v=await service.echo({name:'x',read:()=>8});assert.equal(v.name,'x');assert.equal(await v.read(),8);});
test('async return of implicit capability',async()=>{const service=auto.ref({async open(){return auto.ref({read:()=>12})}});assert.equal(await service.open().read(),12);});
test('getter not executed',()=>{let touched=false;const service=auto.ref({echo:x=>x});assert.throws(()=>service.echo({get secret(){touched=true;return 1}}),/Accessors/);assert.equal(touched,false);});
test('explicit mode rejects no callback automatically (mock inspection)',async()=>{const f=()=>1;const service=ref({echo:x=>x});assert.throws(()=>service.echo(f),/Explicit ref/);});

test('cycles rejected',()=>{const a={};a.self=a;assert.throws(()=>auto.ref({echo:x=>x}).echo(a),/Cyclic/);});
test('array getters rejected',()=>{const a=[];Object.defineProperty(a,0,{get(){throw Error('executed')}});assert.throws(()=>auto.ref({echo:x=>x}).echo(a),/accessor/);});
test('publish rejects data',async()=>{await assert.rejects(auto.publish(3),/Expected capability/);});
test('explicit method receiver',async()=>{const x={n:2,inc(){return ++this.n}};const c=auto.ref({inc:x.inc.bind(x)});assert.equal(await c.inc(),3);});
test('rejected promise propagates',async()=>{await assert.rejects(async()=>await auto.ref(Promise.reject(Error('offline'))),/offline/);});
