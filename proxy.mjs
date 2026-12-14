// Trusted adapter; inject Endo E, Far, harden, passStyleOf and network hooks.
export function makeInterface({ E, Far, harden, passStyleOf, redeem, publish: register, implicit = true }) {
  const raw = new WeakMap(), cache = new WeakMap(), locals = new WeakMap();
  const object = x => x !== null && (typeof x === 'object' || typeof x === 'function');
  const style = x => { try { return passStyleOf(x); } catch { return undefined; } };
  function encode(x, seen = new Set()) {
    if (!object(x)) return x;
    if (raw.has(x)) return raw.get(x)();
    if (Array.isArray(x)) {
      if (seen.has(x)) throw new TypeError("Cyclic copy data");
      seen.add(x); try { return harden(Array.from({length:x.length}, (_,i)=>{ const d=Object.getOwnPropertyDescriptor(x,String(i)); if (!d || !("value" in d)) throw new TypeError("Sparse or accessor array"); return encode(d.value,seen); })); } finally { seen.delete(x); }
    }
    if (implicit && typeof x === "function" && style(x) !== "remotable") return encode(ref(x));
    if (style(x) === 'remotable') return x;
    if (style(x) === 'promise') return x;
    if (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null) {
      const descriptors = Object.getOwnPropertyDescriptors(x);
      const ds = Reflect.ownKeys(descriptors).map(k => descriptors[k]);
      if (ds.some(d => !("value" in d))) throw new TypeError("Accessors not supported");
      if (seen.has(x)) throw new TypeError('Cyclic copy data');
      seen.add(x);
      try { return harden(Object.fromEntries(Reflect.ownKeys(x).map(k => {
        const d = Object.getOwnPropertyDescriptor(x,k);
        if (typeof k !== 'string' || !d.enumerable) throw new TypeError('Expected enumerable string keys');
        return [k, encode(d.value,seen)];
      }))); } finally { seen.delete(x); }
    }
    if (typeof x === 'function') throw new TypeError('Explicit ref required');
    return x;
  }
  function decode(x) {
    if (style(x) === 'remotable' || style(x) === 'promise') return wrap(x);
    if (Array.isArray(x)) return Object.freeze(x.map(decode));
    if (style(x) === 'copyRecord') return Object.freeze(Object.fromEntries(Reflect.ownKeys(x).map(k=>[k,decode(x[k])])));
    return x;
  }
  function wrap(target) {
    if (object(target) && cache.has(target)) return cache.get(target);
    const settled = style(target) === 'remotable';
    const proxy = new Proxy((...args)=>{}, {
      get(_, key) {
        if (key === 'then') return settled ? undefined : (yes,no)=>E.resolve(target).then(decode).then(yes,no);
        if (key === Symbol.toStringTag) return 'Capability';
        let pending, started = false;
        const get = () => { if (!started) { pending = E.get(target)[key]; started = true; } return pending; };
        const member = new Proxy((...args)=>{}, {
          apply(_,__,args) { return wrap(E(target)[key](...args.map(x=>encode(x)))); },
          get(_,k) { return wrap(get())[k]; }
        });
        raw.set(member,get);
        return member;
      },
      apply(_,__,args) { return wrap(E(target)(...args.map(x=>encode(x)))); }
    });
    raw.set(proxy,()=>target);
    if (object(target)) cache.set(target,proxy);
    return proxy;
  }
  function result(x) {
    if (object(x) && raw.has(x)) return encode(x);
    if (style(x) === "promise") return E.resolve(x).then(v=>encode(v));
    return encode(x);
  }
  function ref(x) {
    if (object(x) && raw.has(x)) return x;
    if (typeof x === 'string' && x.startsWith('ocapn:')) return wrap(E.resolve().then(()=>redeem(x)));
    if (style(x) === 'remotable' || style(x) === 'promise') return wrap(x);
    if (!object(x)) throw new TypeError('Expected capability, promise or sturdyref');
    if (locals.has(x)) return locals.get(x);
    const methods = typeof x === 'function' ? (...args)=>result(x(...args.map(decode))) : Object.fromEntries(Reflect.ownKeys(x).map(k=>{
      const d=Object.getOwnPropertyDescriptor(x,k);
      if (typeof d.value !== 'function' || k === 'then') throw new TypeError('Expected method-only object without then');
      return [k,(...args)=>result(Reflect.apply(d.value,x,args.map(decode)))];
    }));
    const p=wrap(Far('Capability',methods)); locals.set(x,p); return p;
  }
  return { ref, publish: async x=>{ const v=await E.resolve(encode(x)); if(style(v)!=="remotable") throw new TypeError("Expected capability"); return register(v); }, sendOnly: x=>new Proxy((...args)=>{}, {
    get(_,k) { if(k==='then') return undefined; return (...args)=>E.sendOnly(encode(x))[k](...args.map(x=>encode(x))); },
    apply(_,__,args) { return E.sendOnly(encode(x))(...args.map(x=>encode(x))); }
  }) };
}
