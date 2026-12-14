import '@endo/init';
import { E } from '@endo/eventual-send';
import { Far, passStyleOf } from '@endo/marshal';
import { makeInterface } from './proxy.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const {ref}=makeInterface({E,Far,passStyleOf,harden:globalThis.harden});
test('real Endo pipeline and nested callback',async()=>{
 const service=ref({open:()=>ref({read:()=>42}),call:cb=>cb(3)});
 assert.equal(await service.open().read(),42);
 assert.equal(await service.call(x=>x+1),4);
});
test('real Endo copy record with embedded reference',async()=>{
 const echo=ref({echo:x=>x});
 const result=await echo.echo({name:'test',read:()=>7});
 assert.equal(result.name,'test');assert.equal(await result.read(),7);
});
