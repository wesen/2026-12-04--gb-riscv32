// vendored from wesen/2026-11-24--compiler-workbench research/r5 at 1a404177f80444c27a060e3f16646c0d562c04b1; regenerate with tools/hir/vendor.js
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all2) => {
  for (var name in all2)
    __defProp(target, name, { get: all2[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../wesen/cw-r5/.vendor-entry.ts
var vendor_entry_exports = {};
__export(vendor_entry_exports, {
  framework: () => framework_exports,
  stdlib: () => stdlib_exports
});
module.exports = __toCommonJS(vendor_entry_exports);

// ../wesen/cw-r5/src/framework/index.ts
var framework_exports = {};
__export(framework_exports, {
  AlgorithmRegistry: () => AlgorithmRegistry,
  AnalysisManager: () => AnalysisManager,
  CheckResultType: () => CheckResultType,
  CompilationRun: () => CompilationRun,
  ContractError: () => ContractError,
  FiniteNumber: () => FiniteNumber,
  IRStore: () => IRStore,
  Integer: () => Integer,
  JsonValue: () => JsonValue,
  PassError: () => PassError,
  QueryRuntime: () => QueryRuntime,
  ScopedMap: () => ScopedMap,
  StrategyFault: () => StrategyFault,
  StrategyRejected: () => StrategyRejected,
  affectedEntities: () => affectedEntities,
  algorithm: () => algorithm,
  all: () => all,
  apply: () => apply,
  applyTransformation: () => applyTransformation,
  applyTransformationSync: () => applyTransformationSync,
  assert: () => assert,
  assertValid: () => assertValid,
  attempt: () => attempt,
  attemptStep: () => attemptStep,
  bind: () => bind,
  binding: () => binding,
  byParts: () => byParts,
  canonical: () => canonical,
  checkCoverage: () => checkCoverage,
  choose: () => choose,
  chooseBest: () => chooseBest,
  compareText: () => compareText,
  composeCertificate: () => composeCertificate,
  composeCorrespondence: () => composeCorrespondence,
  correspondenceFromDerivation: () => correspondenceFromDerivation,
  correspondencePairs: () => correspondencePairs,
  createArtifact: () => createArtifact,
  createIRArtifact: () => createIRArtifact,
  creditLink: () => creditLink,
  dataflow: () => dataflow,
  decideCase: () => decideCase,
  decision: () => decision,
  declared: () => declared,
  deepFreeze: () => deepFreeze,
  defineAdapter: () => defineAdapter,
  defineAnalysis: () => defineAnalysis,
  defineIR: () => defineIR,
  defineInvariant: () => defineInvariant,
  defineProperty: () => defineProperty,
  defineTransformation: () => defineTransformation,
  defineType: () => defineType,
  describeDefinition: () => describeDefinition,
  deserialize: () => deserialize,
  deserializeIR: () => deserializeIR,
  diff: () => diff,
  diffPlans: () => diff2,
  differential: () => differential,
  differentialCheck: () => differentialCheck,
  differentialSpec: () => differentialSpec,
  eachPart: () => eachPart,
  exact: () => exact,
  exactCost: () => exactCost,
  execute: () => execute,
  executeOrThrow: () => executeOrThrow,
  find: () => find,
  fingerprint: () => fingerprint,
  firstDecided: () => firstDecided,
  fork: () => fork,
  fromDifferential: () => fromDifferential,
  identityAlgorithm: () => identityAlgorithm,
  identityCertificate: () => identityCertificate,
  immutable: () => immutable,
  inPlaceInput: () => inPlaceInput,
  insertAfter: () => insertAfter,
  invertCorrespondence: () => invertCorrespondence,
  isCanonical: () => isCanonical,
  isCross: () => isCross,
  literal: () => literal,
  locality: () => locality,
  makeCorrespondence: () => makeCorrespondence,
  makeDerivation: () => makeDerivation,
  openIR: () => openIR,
  orThrow: () => orThrow,
  passAlgorithm: () => passAlgorithm,
  plan: () => plan,
  project: () => project,
  provenanceLabels: () => provenanceLabels,
  readIR: () => readIR,
  ref: () => ref3,
  registerStrategyLeaf: () => registerStrategyLeaf,
  relationOf: () => relationOf,
  repeatUntilStable: () => repeatUntilStable,
  replayChoice: () => replayChoice,
  require: () => require2,
  reserveDifferentialReuse: () => reserveDifferentialReuse,
  run: () => run,
  runDifferential: () => runDifferential,
  runSync: () => runSync,
  sampledCost: () => sampledCost,
  seededRandom: () => seededRandom,
  semanticCorrespondence: () => semanticCorrespondence,
  separable: () => separable,
  seq: () => seq,
  sequence: () => sequence,
  serialize: () => serialize,
  sha256: () => sha256,
  sha256Parts: () => sha256Parts,
  spanning: () => spanning,
  step: () => step,
  syncFunction: () => syncFunction,
  synchronous: () => synchronous,
  tallyOf: () => tallyOf,
  task: () => task,
  traceBack: () => traceBack,
  traceEntity: () => traceEntity,
  transformation: () => transformation,
  validateArtifact: () => validateArtifact,
  validateDerivation: () => validateDerivation,
  wait: () => wait,
  walk: () => walk2,
  walkDominatorTree: () => walkDominatorTree,
  whyEntity: () => whyEntity,
  within: () => within
});

// ../wesen/cw-r5/src/framework/core/steps.ts
var isThenable = (x) => !!x && (typeof x === "object" || typeof x === "function") && typeof x.then === "function";
function* wait(value2) {
  return yield value2;
}
async function driveAsync(steps) {
  return awaitFrom(steps, steps.next());
}
async function awaitFrom(steps, step2) {
  while (!step2.done) {
    let answer;
    try {
      answer = await step2.value;
    } catch (error) {
      step2 = steps.throw(error);
      continue;
    }
    step2 = steps.next(answer);
  }
  return step2.value;
}
function drive(steps) {
  let step2 = steps.next();
  while (!step2.done) {
    if (isThenable(step2.value)) return awaitFrom(steps, step2);
    step2 = steps.next(step2.value);
  }
  return step2.value;
}
function driveSync(steps, what) {
  let step2 = steps.next();
  while (!step2.done) {
    if (isThenable(step2.value)) {
      void Promise.resolve(step2.value).catch(() => {
      });
      do
        step2 = steps.return(void 0);
      while (!step2.done);
      throw new Error(`${what}: a step answered asynchronously; use the asynchronous driver`);
    }
    step2 = steps.next(step2.value);
  }
  return step2.value;
}

// ../wesen/cw-r5/src/framework/core/sha256.ts
var nodeCrypto = (() => {
  try {
    const p = globalThis.process;
    const m = p?.getBuiltinModule?.("node:crypto");
    return m && typeof m.createHash === "function" ? m : null;
  } catch {
    return null;
  }
})();
var K = new Int32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
function compress(h, w, b, start, end) {
  let h0 = h[0], h1 = h[1], h2 = h[2], h3 = h[3], h4 = h[4], h5 = h[5], h6 = h[6], h7 = h[7];
  for (let off = start; off < end; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + 4 * i;
      w[i] = b[j] << 24 | b[j + 1] << 16 | b[j + 2] << 8 | b[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = (x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3;
      const s1 = (y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 | 0;
    }
    let a = h0, c1 = h1, c2 = h2, d = h3, e = h4, f = h5, g = h6, k = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7);
      const t1 = k + S1 + (e & f ^ ~e & g) + K[i] + w[i] | 0;
      const S0 = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10);
      const t2 = S0 + (a & c1 ^ a & c2 ^ c1 & c2) | 0;
      k = g;
      g = f;
      f = e;
      e = d + t1 | 0;
      d = c2;
      c2 = c1;
      c1 = a;
      a = t1 + t2 | 0;
    }
    h0 = h0 + a | 0;
    h1 = h1 + c1 | 0;
    h2 = h2 + c2 | 0;
    h3 = h3 + d | 0;
    h4 = h4 + e | 0;
    h5 = h5 + f | 0;
    h6 = h6 + g | 0;
    h7 = h7 + k | 0;
  }
  h[0] = h0;
  h[1] = h1;
  h[2] = h2;
  h[3] = h3;
  h[4] = h4;
  h[5] = h5;
  h[6] = h6;
  h[7] = h7;
}
var isHigh = (c) => c >= 55296 && c <= 56319;
var isLow = (c) => c >= 56320 && c <= 57343;
var Sha256 = class _Sha256 {
  #h = new Int32Array([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  #w = new Int32Array(64);
  #buf = new Uint8Array(1 << 16);
  #have = 0;
  #bytes = 0;
  #pending = "";
  // a high surrogate that ended the previous piece
  #done = false;
  static #encoder = new TextEncoder();
  update(text2) {
    if (this.#done) throw new Error("sha256: update after digest");
    if (this.#pending) {
      text2 = this.#pending + text2;
      this.#pending = "";
    }
    if (text2.length && isHigh(text2.charCodeAt(text2.length - 1))) {
      this.#pending = text2[text2.length - 1];
      text2 = text2.slice(0, -1);
    }
    let pos = 0;
    while (pos < text2.length) {
      let end = Math.min(text2.length, pos + Math.floor((this.#buf.length - this.#have) / 3));
      if (end < text2.length && isHigh(text2.charCodeAt(end - 1))) end--;
      const r = _Sha256.#encoder.encodeInto(
        pos === 0 && end === text2.length ? text2 : text2.slice(pos, end),
        this.#buf.subarray(this.#have)
      );
      pos += r.read;
      this.#have += r.written;
      this.#bytes += r.written;
      const whole = this.#have & ~63;
      if (whole) {
        compress(this.#h, this.#w, this.#buf, 0, whole);
        this.#buf.copyWithin(0, whole, this.#have);
        this.#have -= whole;
      }
      if (r.read === 0) break;
    }
    return this;
  }
  digest() {
    if (this.#pending) {
      const r = _Sha256.#encoder.encode(this.#pending);
      this.#pending = "";
      this.#buf.set(r, this.#have);
      this.#have += r.length;
      this.#bytes += r.length;
    }
    this.#done = true;
    const have = this.#have;
    const tail = new Uint8Array(have + 9 + 63 & ~63);
    tail.set(this.#buf.subarray(0, have));
    tail[have] = 128;
    const bits2 = this.#bytes * 8;
    const view = new DataView(tail.buffer);
    view.setUint32(tail.length - 8, Math.floor(bits2 / 4294967296));
    view.setUint32(tail.length - 4, bits2 >>> 0);
    compress(this.#h, this.#w, tail, 0, tail.length);
    let out = "";
    for (let i = 0; i < 8; i++) out += (this.#h[i] >>> 0).toString(16).padStart(8, "0");
    return out;
  }
};
function sha256Parts(parts) {
  if (nodeCrypto) {
    let split = false;
    for (let i = 0; i + 1 < parts.length; i++) {
      const a = parts[i], b = parts[i + 1];
      if (a.length && b.length && isHigh(a.charCodeAt(a.length - 1)) && isLow(b.charCodeAt(0))) split = true;
    }
    const h = nodeCrypto.createHash("sha256");
    if (split) h.update(parts.join(""), "utf8");
    else for (const p of parts) h.update(p, "utf8");
    return h.digest("hex");
  }
  const s = new Sha256();
  for (const p of parts) s.update(p);
  return s.digest();
}

// ../wesen/cw-r5/src/framework/core/data.ts
var CANONICAL = /* @__PURE__ */ new WeakSet();
var TEXT = /* @__PURE__ */ new WeakMap();
var RECORD_MIN = 64;
function sortedKeys(v) {
  const keys = Object.keys(v);
  for (let i = 1; i < keys.length; i++) if (keys[i - 1] > keys[i]) return keys.sort();
  return keys;
}
function encodeCanonical(v) {
  const cached = TEXT.get(v);
  if (cached !== void 0) return cached;
  let result;
  if (Array.isArray(v)) {
    let s = "[";
    for (let i = 0; i < v.length; i++) {
      if (i) s += ",";
      const x = v[i];
      s += x !== null && typeof x === "object" ? encodeCanonical(x) : encodePrimitive(x);
    }
    result = s + "]";
  } else {
    let s = "{";
    const keys = sortedKeys(v);
    for (let i = 0; i < keys.length; i++) {
      if (i) s += ",";
      const x = v[keys[i]];
      s += JSON.stringify(keys[i]) + ":" + (x !== null && typeof x === "object" ? encodeCanonical(x) : encodePrimitive(x));
    }
    result = s + "}";
  }
  if (result.length >= RECORD_MIN) TEXT.set(v, result);
  return result;
}
function encodePrimitive(v) {
  if (v === null) return "null";
  if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("IR data must contain only finite numbers");
    return Object.is(v, -0) ? "0" : String(v);
  }
  throw new Error(`IR data cannot contain ${typeof v}`);
}
function canonical(value2) {
  const ancestors2 = /* @__PURE__ */ new Set();
  function encode(v) {
    if (v === null) return "null";
    if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error("IR data must contain only finite numbers");
      return Object.is(v, -0) ? "0" : String(v);
    }
    if (typeof v !== "object") throw new Error(`IR data cannot contain ${typeof v}`);
    if (CANONICAL.has(v)) return encodeCanonical(v);
    const cached = TEXT.get(v);
    if (cached !== void 0) return cached;
    if (ancestors2.has(v)) throw new Error("IR data cannot contain cycles");
    const prototype = Object.getPrototypeOf(v);
    if (!Array.isArray(v) && prototype !== Object.prototype && prototype !== null) {
      throw new Error("IR data must be plain records or arrays");
    }
    ancestors2.add(v);
    let result;
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length)
        throw new Error("IR arrays cannot be sparse or have extra properties");
      if (Object.getOwnPropertySymbols(v).length) throw new Error("IR arrays cannot contain symbol keys");
      const entries = [];
      for (let i = 0; i < v.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(v, String(i));
        if (!descriptor || !("value" in descriptor))
          throw new Error("IR arrays require own data elements without holes or accessors");
        entries.push(encode(descriptor.value));
      }
      result = "[" + entries.join(",") + "]";
    } else {
      if (Object.getOwnPropertySymbols(v).length) throw new Error("IR data cannot contain symbol keys");
      result = "{" + Object.keys(v).sort().map((k) => {
        const descriptor = Object.getOwnPropertyDescriptor(v, k);
        if (!("value" in descriptor)) throw new Error("IR data cannot contain accessors");
        return JSON.stringify(k) + ":" + encode(descriptor.value);
      }).join(",") + "}";
    }
    ancestors2.delete(v);
    if (result.length >= RECORD_MIN && CANONICAL.has(v)) TEXT.set(v, result);
    return result;
  }
  return encode(value2);
}
function deepFreeze(value2) {
  if (value2 && typeof value2 === "object" && !Object.isFrozen(value2)) {
    Object.freeze(value2);
    for (const child of Object.values(value2)) deepFreeze(child);
  }
  return value2;
}
function immutable(value2) {
  const ancestors2 = /* @__PURE__ */ new Set();
  function build(v) {
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error("IR data must contain only finite numbers");
      return Object.is(v, -0) ? 0 : v;
    }
    if (typeof v !== "object") throw new Error(`IR data cannot contain ${typeof v}`);
    if (CANONICAL.has(v)) return v;
    if (ancestors2.has(v)) throw new Error("IR data cannot contain cycles");
    const prototype = Object.getPrototypeOf(v);
    if (!Array.isArray(v) && prototype !== Object.prototype && prototype !== null) {
      throw new Error("IR data must be plain records or arrays");
    }
    ancestors2.add(v);
    let out;
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length)
        throw new Error("IR arrays cannot be sparse or have extra properties");
      if (Object.getOwnPropertySymbols(v).length) throw new Error("IR arrays cannot contain symbol keys");
      const items = new Array(v.length);
      for (let i = 0; i < v.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(v, i);
        if (!descriptor || !("value" in descriptor))
          throw new Error("IR arrays require own data elements without holes or accessors");
        items[i] = build(descriptor.value);
      }
      out = items;
    } else {
      if (Object.getOwnPropertySymbols(v).length) throw new Error("IR data cannot contain symbol keys");
      const record2 = {};
      for (const k of Object.keys(v).sort()) {
        const descriptor = Object.getOwnPropertyDescriptor(v, k);
        if (!("value" in descriptor)) throw new Error("IR data cannot contain accessors");
        const x = build(descriptor.value);
        if (k === "__proto__")
          Object.defineProperty(record2, k, { value: x, enumerable: true, writable: true, configurable: true });
        else record2[k] = x;
      }
      out = record2;
    }
    ancestors2.delete(v);
    Object.freeze(out);
    CANONICAL.add(out);
    return out;
  }
  return build(value2);
}
function sha256(text2) {
  return sha256Parts([text2]);
}
var HASH = /* @__PURE__ */ new WeakMap();
function fingerprint(value2) {
  if (value2 && typeof value2 === "object" && CANONICAL.has(value2)) {
    let h = HASH.get(value2);
    if (h === void 0) HASH.set(value2, h = sha256(canonical(value2)));
    return h;
  }
  return sha256(canonical(value2));
}
var REVISION = /* @__PURE__ */ new WeakMap();
function revisionOf(kind, schemaVersion, value2) {
  if (typeof kind !== "string" || typeof schemaVersion !== "string")
    return fingerprint({ kind, schemaVersion, value: value2 });
  const hashIt = () => sha256Parts([
    '{"kind":' + JSON.stringify(kind) + ',"schemaVersion":' + JSON.stringify(schemaVersion) + ',"value":',
    canonical(value2),
    "}"
  ]);
  if (!value2 || typeof value2 !== "object" || !CANONICAL.has(value2)) return hashIt();
  const key2 = kind + "\0" + schemaVersion;
  let m = REVISION.get(value2);
  if (!m) REVISION.set(value2, m = /* @__PURE__ */ new Map());
  let h = m.get(key2);
  if (h === void 0) m.set(key2, h = hashIt());
  return h;
}
var VALIDATED = /* @__PURE__ */ new WeakMap();
function validateOnce(validator, value2, check, thisArg) {
  const cacheable = !!value2 && typeof value2 === "object" && CANONICAL.has(value2);
  const seen = cacheable ? VALIDATED.get(validator) : void 0;
  if (seen?.has(value2)) return;
  const result = validator.call(thisArg, value2);
  check?.(result);
  if (!cacheable) return;
  let s = seen ?? VALIDATED.get(validator);
  if (!s) VALIDATED.set(validator, s = /* @__PURE__ */ new WeakSet());
  s.add(value2);
}
function isCanonical(value2) {
  return !!value2 && typeof value2 === "object" && CANONICAL.has(value2);
}
function sameCanonical(a, b) {
  const eq = (x, y) => {
    if (x === y) return true;
    if (!x || !y || typeof x !== "object" || typeof y !== "object") return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    const kx = Object.keys(x), ky = Object.keys(y);
    if (kx.length !== ky.length) return false;
    for (let i = 0; i < kx.length; i++) {
      if (kx[i] !== ky[i]) return false;
      if (!eq(x[kx[i]], y[ky[i]])) return false;
    }
    return true;
  };
  return eq(immutable(a), immutable(b));
}

// ../wesen/cw-r5/src/framework/ir/common.ts
var IRError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "IRError";
  }
};
var IRBudgetError = class extends IRError {
  constructor(budget, limit2) {
    super("ir.budget", `IR ${budget} budget exhausted at ${limit2}; no complete query result is available`);
    this.budget = budget;
    this.limit = limit2;
    this.name = "IRBudgetError";
  }
};
var nonempty = (value2) => typeof value2 === "string" && value2.trim().length > 0;
function requireText(value2, label) {
  if (!nonempty(value2)) throw new IRError("ir.invalid", `${label} must be nonempty text`);
}
function requireRecord(value2, label) {
  if (!value2 || typeof value2 !== "object" || Array.isArray(value2))
    throw new IRError("ir.invalid", `${label} must be a plain record`);
  if (!isCanonical(value2)) canonical(value2);
}
function limit(value2, fallback, name, allowZero = false) {
  const result = value2 ?? fallback;
  if (!Number.isSafeInteger(result) || result < (allowZero ? 0 : 1))
    throw new IRError(
      "ir.invalid",
      `${name} must be a ${allowZero ? "nonnegative" : "positive"} safe integer`
    );
  return result;
}
function synchronous(value2, label) {
  if (value2 && (typeof value2 === "object" || typeof value2 === "function") && typeof value2.then === "function") {
    void Promise.resolve(value2).catch(() => {
    });
    throw new IRError("ir.async", `${label} must be synchronous`);
  }
  return value2;
}
function syncFunction(fn, label) {
  if (fn.constructor.name === "AsyncFunction" || fn.constructor.name === "AsyncGeneratorFunction" || fn.constructor.name === "GeneratorFunction")
    throw new IRError("ir.async", `${label} must be synchronous`);
}
var revisionRef = (artifact) => immutable({
  artifact: artifact.id,
  revision: artifact.revision
});
var sameRevision = (a, b) => a.artifact === b.artifact && a.revision === b.revision;
var refKey = (ref5) => canonical([ref5.artifact, ref5.revision, ref5.entity]);
var compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// ../wesen/cw-r5/src/framework/ir/adapters.ts
var categories = /* @__PURE__ */ new Set(["containment", "dependency", "binding", "adjacency", "provenance", "control"]);
var captured = /* @__PURE__ */ new WeakSet();
var requiredFunctions = ["entities", "resolve", "relations", "describe"];
var optionalFunctions = [
  "roots",
  "validate",
  "rebuild",
  "operation",
  "serialize",
  "deserialize",
  "visualize"
];
function defineAdapter(definition) {
  if (captured.has(definition)) return definition;
  if (!definition || typeof definition !== "object")
    throw new IRError("ir.adapter", "Expected an adapter definition");
  const prototype = Object.getPrototypeOf(definition);
  if (prototype !== Object.prototype && prototype !== null)
    throw new IRError(
      "ir.adapter",
      "Adapter definitions must be plain records with own callback properties; wrap class methods explicitly"
    );
  for (const key2 of Reflect.ownKeys(definition)) {
    if (typeof key2 !== "string" || !("value" in Object.getOwnPropertyDescriptor(definition, key2)))
      throw new IRError("ir.adapter", "Adapter definitions require own data properties");
  }
  for (const key2 of ["id", "version", "kind", "schemaVersion", "description"])
    requireText(definition[key2], `Adapter ${key2}`);
  requireRecord(definition.relationKinds, "Adapter relation kinds");
  for (const [name, category] of Object.entries(definition.relationKinds)) {
    requireText(name, "Relation name");
    if (!categories.has(category)) throw new IRError("ir.adapter", `Unknown relation category ${category}`);
  }
  for (const name of requiredFunctions)
    if (typeof definition[name] !== "function") throw new IRError("ir.adapter", `Adapter requires ${name}`);
  for (const name of [...requiredFunctions, ...optionalFunctions]) {
    if (definition[name] !== void 0 && typeof definition[name] !== "function")
      throw new IRError("ir.adapter", `Adapter ${name} must be callable`);
    if (definition[name] && !["entities", "relations"].includes(name))
      syncFunction(definition[name], `Adapter ${name}`);
  }
  if (definition.rebuild && !definition.validate)
    throw new IRError("ir.adapter", "Rewritable adapters require a native value validator");
  if (Boolean(definition.serialize) !== Boolean(definition.deserialize))
    throw new IRError("ir.adapter", "Serializable adapters require serialize and deserialize together");
  const result = Object.freeze({
    ...definition,
    relationKinds: immutable(definition.relationKinds)
  });
  captured.add(result);
  return result;
}
function describeAdapter(adapter) {
  const a = defineAdapter(adapter);
  const capabilities = ["Traversable", "Queryable", "Diffable"];
  if (a.rebuild) capabilities.push("Rewritable");
  if (a.validate) capabilities.push("Verifiable");
  if (a.serialize) capabilities.push("Serializable");
  if (a.visualize) capabilities.push("Visualizable");
  if (a.operation) capabilities.push("Operations");
  return immutable({
    id: a.id,
    version: a.version,
    kind: a.kind,
    schemaVersion: a.schemaVersion,
    description: a.description,
    relationKinds: a.relationKinds,
    capabilities
  });
}
var VERIFIED = /* @__PURE__ */ new WeakSet();
var PROJECTED = /* @__PURE__ */ new WeakMap();
function createIRArtifact(definition, id, value2) {
  const adapter = defineAdapter(definition);
  requireText(id, "Artifact ID");
  const snapshot = immutable(value2);
  if (adapter.validate)
    validateOnce(adapter.validate, snapshot, (r) => synchronous(r, "Adapter validation"), adapter);
  const artifact = immutable({
    id,
    kind: adapter.kind,
    schemaVersion: adapter.schemaVersion,
    value: snapshot,
    contentHash: fingerprint(snapshot),
    revision: revisionOf(adapter.kind, adapter.schemaVersion, snapshot)
  });
  project(adapter, artifact.value);
  VERIFIED.add(artifact);
  return artifact;
}
function validateIRArtifact(definition, artifact) {
  const adapter = defineAdapter(definition), snapshot = immutable(artifact);
  requireText(snapshot.id, "Artifact ID");
  if (snapshot.kind !== adapter.kind || snapshot.schemaVersion !== adapter.schemaVersion)
    throw new IRError("ir.kind", `Adapter ${adapter.id} requires ${adapter.kind}@${adapter.schemaVersion}`);
  if (!VERIFIED.has(snapshot) && (snapshot.contentHash !== fingerprint(snapshot.value) || snapshot.revision !== revisionOf(snapshot.kind, snapshot.schemaVersion, snapshot.value)))
    throw new IRError("ir.revision", "Artifact content/revision hash does not match its value");
  VERIFIED.add(snapshot);
  if (adapter.validate)
    validateOnce(adapter.validate, snapshot.value, (r) => synchronous(r, "Adapter validation"), adapter);
  return snapshot;
}
function validateEntity(entity) {
  const e = immutable(entity);
  requireText(e.id, "Entity ID");
  requireText(e.kind, "Entity kind");
  requireRecord(e.attributes, "Entity attributes");
  if (Object.keys(e).some((k) => !["id", "kind", "attributes"].includes(k)))
    throw new IRError("ir.entity", "Entity projection permits only id, kind and attributes");
  return e;
}
var VALID_ENTITIES = /* @__PURE__ */ new WeakSet();
var VALID_RELATIONS = /* @__PURE__ */ new WeakMap();
function validateGraph(adapter, input) {
  const graph = immutable(input);
  if (!Array.isArray(graph.entities) || !Array.isArray(graph.relations) || !Array.isArray(graph.roots))
    throw new IRError("ir.graph", "Expected entities, relations and roots arrays");
  const entities = /* @__PURE__ */ new Set(), relations = /* @__PURE__ */ new Set();
  for (const e of graph.entities) {
    if (!VALID_ENTITIES.has(e)) {
      validateEntity(e);
      VALID_ENTITIES.add(e);
    }
    if (entities.has(e.id)) throw new IRError("ir.entity", `Duplicate entity ${e.id}`);
    entities.add(e.id);
  }
  let shaped = captured.has(adapter) ? VALID_RELATIONS.get(adapter) : void 0;
  if (!shaped && captured.has(adapter)) VALID_RELATIONS.set(adapter, shaped = /* @__PURE__ */ new WeakSet());
  for (const r of graph.relations) {
    const known = !!shaped?.has(r);
    if (!known) {
      requireText(r.id, "Relation ID");
      requireText(r.kind, "Relation kind");
      if (!Object.hasOwn(adapter.relationKinds, r.kind) || adapter.relationKinds[r.kind] !== r.category)
        throw new IRError("ir.relation", `Undeclared or mistyped relation ${r.kind}`);
    }
    if (!entities.has(r.from) || !entities.has(r.to))
      throw new IRError("ir.relation", `Dangling relation ${r.id}: ${r.from} -> ${r.to}`);
    if (relations.has(r.id)) throw new IRError("ir.relation", `Duplicate relation ${r.id}`);
    if (!known) {
      if (r.order !== void 0 && (!Number.isSafeInteger(r.order) || r.order < 0))
        throw new IRError("ir.relation", `Invalid order on ${r.id}`);
      if (r.attributes !== void 0) requireRecord(r.attributes, "Relation attributes");
      if (Object.keys(r).some((k) => !["id", "kind", "category", "from", "to", "order", "attributes"].includes(k)))
        throw new IRError("ir.relation", `Unknown relation field on ${r.id}`);
      shaped?.add(r);
    }
    relations.add(r.id);
  }
  if (new Set(graph.roots).size !== graph.roots.length || graph.roots.some((r) => !entities.has(r)))
    throw new IRError("ir.roots", "Roots must be unique existing entity IDs");
  return immutable({
    entities: [...graph.entities].sort((a, b) => compareText(a.id, b.id)),
    relations: [...graph.relations].sort(compareRelations),
    roots: graph.roots
  });
}
function compareRelations(a, b) {
  return compareText(a.from, b.from) || compareText(a.kind, b.kind) || (a.order ?? 0) - (b.order ?? 0) || compareText(a.id, b.id);
}
function project(adapter, value2) {
  const cacheable = isCanonical(value2) && captured.has(adapter);
  const cached = cacheable ? PROJECTED.get(adapter)?.get(value2) : void 0;
  if (cached) return cached;
  const graph = projectUncached(adapter, value2);
  if (cacheable) {
    let m = PROJECTED.get(adapter);
    if (!m) PROJECTED.set(adapter, m = /* @__PURE__ */ new WeakMap());
    m.set(value2, graph);
  }
  return graph;
}
function projectUncached(adapter, value2) {
  const entities = [...synchronous(adapter.entities(value2), "Entity enumeration")];
  const relations = [...synchronous(adapter.relations(value2), "Relation enumeration")];
  const incoming = new Set(relations.filter((r) => r.category === "containment").map((r) => r.to));
  const roots = adapter.roots ? synchronous(adapter.roots(value2), "Root enumeration") : entities.filter((e) => !incoming.has(e.id)).map((e) => e.id).sort(compareText);
  const graph = validateGraph(adapter, {
    entities,
    relations,
    roots
  });
  for (const entity of graph.entities) {
    const resolved = synchronous(adapter.resolve(value2, entity.id), "Entity resolution");
    if (!resolved || !sameCanonical(validateEntity(resolved), entity))
      throw new IRError("ir.resolve", `Adapter resolve disagrees with enumeration for ${entity.id}`);
  }
  return graph;
}
function deserializeIR(adapter, id, text2) {
  const a = defineAdapter(adapter);
  if (!a.deserialize) throw new IRError("ir.capability", `Adapter ${a.id} is not Serializable`);
  return createIRArtifact(a, id, synchronous(a.deserialize(text2), "IR deserialization"));
}

// ../wesen/cw-r5/src/framework/ir/store.ts
var sameText = (a, b) => a === b || canonical(a) === canonical(b);
var publications = /* @__PURE__ */ new WeakMap();
var IRStore = class {
  #revisions = /* @__PURE__ */ new Map();
  #heads = /* @__PURE__ */ new Map();
  #generations = /* @__PURE__ */ new Map();
  #publishing = false;
  constructor() {
    publications.set(
      this,
      (base2, next, acceptance, generation) => this.#publish(base2, next, acceptance, generation)
    );
  }
  #key(ref5) {
    return canonical([ref5.artifact, ref5.revision]);
  }
  #snapshot(artifact) {
    const a = immutable(artifact);
    requireText(a.id, "Artifact ID");
    requireText(a.kind, "Artifact kind");
    requireText(a.schemaVersion, "Artifact schema version");
    if (a.contentHash !== fingerprint(a.value) || a.revision !== revisionOf(a.kind, a.schemaVersion, a.value))
      throw new IRError("ir.revision", "Cannot retain a forged artifact revision");
    return a;
  }
  /** Seed a lineage once. Reopening an existing exact revision never changes its head. */
  retain(artifact) {
    if (this.#publishing)
      throw new IRError("ir.reentrant", "Cannot retain revisions during atomic publication");
    const a = this.#snapshot(artifact), key2 = this.#key({
      artifact: a.id,
      revision: a.revision
    }), previous = this.#revisions.get(key2);
    if (previous) {
      if (!sameText(previous, a))
        throw new IRError("ir.revision", "Conflicting artifact at the same revision");
      return previous;
    }
    if (this.#heads.has(a.id))
      throw new IRError(
        "ir.unpublished",
        `Unknown revision of ${a.id}; new revisions must be committed through an edit`
      );
    this.#revisions.set(key2, a);
    this.#heads.set(a.id, a.revision);
    this.#generations.set(a.id, 0);
    return a;
  }
  get(ref5) {
    const result = this.#revisions.get(this.#key(ref5));
    if (!result)
      throw new IRError("ir.revision-missing", `Revision ${ref5.artifact}@${ref5.revision} is not retained`);
    return result;
  }
  head(id) {
    const revision2 = this.#heads.get(id);
    if (!revision2) throw new IRError("ir.revision-missing", `Artifact ${id} is not retained`);
    return this.get({
      artifact: id,
      revision: revision2
    });
  }
  revisions(id) {
    return Object.freeze([...this.#revisions.values()].filter((a) => a.id === id));
  }
  generation(id) {
    this.head(id);
    return this.#generations.get(id);
  }
  assertHead(base2, generation) {
    if (this.#heads.get(base2.id) !== base2.revision)
      throw new IRError(
        "ir.stale-edit",
        `Stale edit: ${base2.id}@${base2.revision} is no longer the current revision`
      );
    if (generation !== void 0 && this.#generations.get(base2.id) !== generation)
      throw new IRError("ir.stale-edit", `Stale edit: ${base2.id} was committed after this edit began`);
    if (!sameText(
      this.get({
        artifact: base2.id,
        revision: base2.revision
      }),
      base2
    ))
      throw new IRError("ir.revision", "Edit base does not match the retained artifact");
  }
  /**
   * Put a prepared revision in the store. With `base` it replaces that lineage's head under compare-and-swap (the
   * protocol an edit commit uses); without it, it opens a lineage the store does not hold yet, like `retain`. The
   * acceptance's commit runs inside the atomic publication window, so the revision and the evidence justifying it
   * become visible together, and a throwing commit leaves the store exactly as it was (F33).
   */
  publish(next, options = {}) {
    return this.#publish(options.base, next, options.acceptance, options.generation);
  }
  /** Internal commit protocol. No asynchronous operation is permitted inside publication. */
  #publish(base2, next, acceptance, generation) {
    if (this.#publishing) throw new IRError("ir.reentrant", "Reentrant IR publication is forbidden");
    if (base2) this.assertHead(base2, generation);
    const a = this.#snapshot(next);
    if (base2) {
      if (a.id !== base2.id || a.kind !== base2.kind || a.schemaVersion !== base2.schemaVersion)
        throw new IRError("ir.lineage", "An edit must preserve artifact identity and native type");
    } else if (this.#heads.has(a.id))
      throw new IRError(
        "ir.lineage",
        `${a.id} already has a head; a prepared revision of another lineage cannot open it`
      );
    if (acceptance) {
      if (typeof acceptance.commit !== "function" || typeof acceptance.rollback !== "function")
        throw new IRError("ir.acceptance", "Verification must return commit and rollback functions");
      syncFunction(acceptance.commit, "Semantic acceptance commit");
      syncFunction(acceptance.rollback, "Semantic acceptance rollback");
    }
    this.#publishing = true;
    try {
      if (acceptance) synchronous(acceptance.commit(), "Semantic acceptance commit");
      this.#revisions.set(
        this.#key({
          artifact: a.id,
          revision: a.revision
        }),
        a
      );
      this.#heads.set(a.id, a.revision);
      this.#generations.set(a.id, base2 ? this.#generations.get(a.id) + 1 : 0);
      return a;
    } finally {
      this.#publishing = false;
    }
  }
};
function publishRevision(store, base2, next, acceptance, generation) {
  const publish = publications.get(store);
  if (!publish) throw new IRError("ir.store", "Unknown revision store");
  return publish(base2, next, acceptance, generation);
}

// ../wesen/cw-r5/src/framework/ir/diff.ts
function diffGraphs(before, after, from, to, operations = []) {
  const entities = [], relations = [];
  const oldEntities = new Map(before.entities.map((e) => [e.id, e])), newEntities = new Map(after.entities.map((e) => [e.id, e]));
  const oldRelations = new Map(before.relations.map((r) => [r.id, r])), newRelations = new Map(after.relations.map((r) => [r.id, r]));
  for (const id of [.../* @__PURE__ */ new Set([...oldEntities.keys(), ...newEntities.keys()])].sort(compareText)) {
    const old = oldEntities.get(id), current = newEntities.get(id);
    if (!old)
      entities.push({
        entity: id,
        kind: "inserted",
        after: current
      });
    else if (!current)
      entities.push({
        entity: id,
        kind: "removed",
        before: old
      });
    else if (old !== current && canonical(old) !== canonical(current))
      entities.push({
        entity: id,
        kind: "updated",
        before: old,
        after: current
      });
  }
  for (const id of [.../* @__PURE__ */ new Set([...oldRelations.keys(), ...newRelations.keys()])].sort(compareText)) {
    const old = oldRelations.get(id), current = newRelations.get(id);
    if (!old)
      relations.push({
        relation: id,
        kind: "inserted",
        after: current
      });
    else if (!current)
      relations.push({
        relation: id,
        kind: "removed",
        before: old
      });
    else if (old !== current && canonical(old) !== canonical(current))
      relations.push({
        relation: id,
        kind: "updated",
        before: old,
        after: current
      });
  }
  const rootsChanged = before.roots !== after.roots && canonical(before.roots) !== canonical(after.roots);
  return immutable({
    from,
    to,
    entities,
    relations,
    ...rootsChanged ? {
      roots: {
        before: before.roots,
        after: after.roots
      }
    } : {},
    operations,
    changed: entities.length > 0 || relations.length > 0 || rootsChanged
  });
}
function diff(before, after) {
  return diffGraphs(before.graph(), after.graph(), revisionRef(before.artifact), revisionRef(after.artifact));
}
function affectedEntities(changes) {
  const refs = /* @__PURE__ */ new Map();
  function add2(revision2, entity) {
    const ref5 = {
      ...revision2,
      entity
    };
    refs.set(refKey(ref5), ref5);
  }
  for (const change of changes.entities) {
    if (change.before) add2(changes.from, change.entity);
    if (change.after) add2(changes.to, change.entity);
  }
  for (const change of changes.relations) {
    if (change.before) {
      add2(changes.from, change.before.from);
      add2(changes.from, change.before.to);
    }
    if (change.after) {
      add2(changes.to, change.after.from);
      add2(changes.to, change.after.to);
    }
  }
  for (const id of changes.roots?.before ?? []) add2(changes.from, id);
  for (const id of changes.roots?.after ?? []) add2(changes.to, id);
  return immutable([...refs.values()].sort((a, b) => compareText(refKey(a), refKey(b))));
}

// ../wesen/cw-r5/src/framework/ir/correspondence.ts
function checkCoverage(correspondence, coverage) {
  const { sourceEntities, targetEntities, entries } = correspondence;
  if (coverage === "nonempty" && (sourceEntities.length || targetEntities.length) && !entries.some((e) => e.from.length || e.to.length))
    return "empty";
  const source = new Set(entries.flatMap((e) => [...e.from]));
  const target = new Set(entries.flatMap((e) => [...e.to]));
  if ((coverage === "source" || coverage === "both") && sourceEntities.some((id) => !source.has(id)))
    return "source";
  if ((coverage === "target" || coverage === "both") && targetEntities.some((id) => !target.has(id)))
    return "target";
  return void 0;
}
function correspondenceFailure(c, from, to, types, coverage) {
  const sameRef2 = (a, b) => a.artifact === b.id && a.revision === b.revision;
  const { source: sourceType, target: targetType } = types;
  canonical(c);
  if (!c.id || !c.relation || !sameRef2(c.from, from) || !sameRef2(c.to, to))
    return "Correspondence must identify exact input/output artifact revisions";
  if (c.entities?.some(
    (e) => !Array.isArray(e.from) || !Array.isArray(e.to) || e.from.some((x) => typeof x !== "string") || e.to.some((x) => typeof x !== "string")
  ))
    return "Correspondence entities must be string lists";
  for (const [label, type, artifact, declared2] of [
    ["source", sourceType, from, c.sourceEntities],
    ["target", targetType, to, c.targetEntities]
  ]) {
    if (!type.entities) continue;
    const actual = new Set(type.entities(artifact.value));
    const listed = new Set(declared2 ?? []);
    const mismatch = [...actual].filter((id) => !listed.has(id)).concat([...listed].filter((id) => !actual.has(id)));
    if (mismatch.length) return `Correspondence ${label} entity mismatch: ${mismatch.join(", ")}`;
    for (const entry of c.entities ?? [])
      for (const id of label === "source" ? entry.from : entry.to)
        if (!actual.has(id)) return `Unknown ${label} entity ${id}`;
  }
  if (coverage !== void 0) {
    const failure = checkCoverage(
      {
        sourceEntities: c.sourceEntities ?? [],
        targetEntities: c.targetEntities ?? [],
        entries: c.entities ?? []
      },
      coverage
    );
    if (failure === "empty") return "Correspondence mapping is empty";
    if (failure === "source") return "Correspondence does not cover every source entity";
    if (failure === "target") return "Correspondence does not cover every target entity";
  }
  if (sourceType.id === targetType.id && sourceType.version === targetType.version && sourceType.entities && targetType.entities) {
    const graph = (ids) => ({
      entities: ids.map((id) => ({ id, kind: "entity", attributes: {} })),
      relations: [],
      roots: []
    });
    const changes = diffGraphs(
      graph(sourceType.entities(from.value)),
      graph(targetType.entities(to.value)),
      c.from,
      c.to
    );
    const removed = new Set(changes.entities.filter((e) => e.kind === "removed").map((e) => e.entity));
    const inserted = new Set(changes.entities.filter((e) => e.kind === "inserted").map((e) => e.entity));
    for (const entry of c.entities ?? []) {
      if (!entry.to.length && entry.from.some((id) => !removed.has(id)))
        return "Correspondence deletes a surviving entity";
      if (!entry.from.length && entry.to.some((id) => !inserted.has(id)))
        return "Correspondence inserts a surviving entity";
    }
  }
  return void 0;
}
function revision(value2) {
  requireText(value2.artifact, "Correspondence artifact");
  requireText(value2.revision, "Correspondence revision");
}
function unique(values, label) {
  if (!Array.isArray(values)) throw new IRError("ir.correspondence", `${label} must be an array`);
  values.forEach((v) => requireText(v, label));
  if (new Set(values).size !== values.length) throw new IRError("ir.correspondence", `Duplicate ${label}`);
  return [...values].sort(compareText);
}
function normalizeReason(reason) {
  if (!reason) return {};
  const out = {};
  if (reason.because !== void 0) {
    if (!Array.isArray(reason.because)) throw new IRError("ir.reason", "because must be an array of strings");
    const because = [
      ...new Set(
        reason.because.map((b) => (requireText(b, "because entry"), b))
      )
    ];
    if (because.length) out.because = because;
  }
  if (reason.note !== void 0) {
    requireText(reason.note, "Reason note");
    out.note = reason.note;
  }
  return out;
}
function mergeReasons(reasons) {
  const because = [...new Set(reasons.flatMap((r) => r.because ?? []))];
  const notes = [...new Set(reasons.flatMap((r) => r.note ? [r.note] : []))];
  return {
    ...because.length ? { because } : {},
    ...notes.length ? { note: notes.join(" > ") } : {}
  };
}
function validateCorrespondence(input) {
  const c = immutable(input);
  if (c.formatVersion !== 1) throw new IRError("ir.correspondence", "Unsupported correspondence format");
  revision(c.from);
  revision(c.to);
  const sourceEntities = unique(c.sourceEntities, "source entity"), targetEntities = unique(c.targetEntities, "target entity");
  const source = new Set(sourceEntities), target = new Set(targetEntities), seenSource = /* @__PURE__ */ new Set(), seenTarget = /* @__PURE__ */ new Set();
  if (!Array.isArray(c.entries))
    throw new IRError("ir.correspondence", "Correspondence entries must be an array");
  const entries = /* @__PURE__ */ new Map();
  for (const entry of c.entries) {
    requireText(entry.relation, "Correspondence relation");
    const from = unique(entry.from, "entry source"), to = unique(entry.to, "entry target");
    if (!from.length && !to.length)
      throw new IRError("ir.correspondence", "Empty-to-empty correspondence has no meaning");
    for (const id of from) {
      if (!source.has(id)) throw new IRError("ir.correspondence", `Unknown source entity ${id}`);
      seenSource.add(id);
    }
    for (const id of to) {
      if (!target.has(id)) throw new IRError("ir.correspondence", `Unknown target entity ${id}`);
      seenTarget.add(id);
    }
    const normalized = {
      from,
      to,
      relation: entry.relation,
      ...normalizeReason(entry)
    };
    entries.set(canonical(normalized), normalized);
  }
  if (seenSource.size !== source.size || seenTarget.size !== target.size)
    throw new IRError(
      "ir.correspondence",
      "Correspondence must account for every source and target entity, including additions/removals"
    );
  return immutable({
    formatVersion: 1,
    from: c.from,
    to: c.to,
    sourceEntities,
    targetEntities,
    // sorted by canonical text; each entry's text is its key, computed once above (IRWB-004)
    entries: [...entries].sort(([a], [b]) => compareText(a, b)).map(([, entry]) => entry)
  });
}
function makeCorrespondence(from, to, sourceEntities, targetEntities, explicit = []) {
  const source = unique(sourceEntities, "source entity"), target = unique(targetEntities, "target entity");
  const targetSet = new Set(target), sourceSet = new Set(source);
  const entries = immutable(explicit).map((e) => ({ ...e }));
  const mappedSource = new Set(entries.flatMap((e) => [...e.from])), mappedTarget = new Set(entries.flatMap((e) => [...e.to]));
  for (const id of source) {
    if (mappedSource.has(id)) continue;
    if (targetSet.has(id)) {
      entries.push({
        from: [id],
        to: [id],
        relation: "retained"
      });
      mappedTarget.add(id);
    } else
      entries.push({
        from: [id],
        to: [],
        relation: "removed"
      });
  }
  for (const id of target)
    if (!mappedTarget.has(id))
      entries.push({
        from: [],
        to: [id],
        relation: sourceSet.has(id) ? "unmapped-origin" : "inserted"
      });
  return validateCorrespondence({
    formatVersion: 1,
    from,
    to,
    sourceEntities: source,
    targetEntities: target,
    entries
  });
}
function composeCorrespondence(first, second, options = {}) {
  const a = validateCorrespondence(first), b = validateCorrespondence(second);
  if (!sameRevision(a.to, b.from) || canonical(a.targetEntities) !== canonical(b.sourceEntities))
    throw new IRError(
      "ir.correspondence-chain",
      "Correspondences do not share the exact intermediate revision and entity universe"
    );
  const maxPairs = limit(options.maxPairs, 1e5, "maxPairs");
  let count = 0;
  const entries = [];
  const append = (from, to, relation, ...reasons) => {
    if (++count > maxPairs) throw new IRBudgetError("correspondence pairs", maxPairs);
    if (from.length || to.length)
      entries.push({
        from,
        to,
        relation,
        ...mergeReasons(reasons)
      });
  };
  const byMiddle = /* @__PURE__ */ new Map();
  for (const e of b.entries)
    for (const middle2 of e.from) byMiddle.set(middle2, [...byMiddle.get(middle2) ?? [], e]);
  for (const e of a.entries) {
    if (!e.to.length) {
      append(e.from, [], e.relation, e);
      continue;
    }
    for (const middle2 of e.to)
      for (const next of byMiddle.get(middle2) ?? []) {
        if (!e.from.length && !next.to.length) continue;
        for (const from of e.from.length ? e.from : [void 0])
          for (const to of next.to.length ? next.to : [void 0]) {
            append(
              from === void 0 ? [] : [from],
              to === void 0 ? [] : [to],
              `${e.relation} > ${next.relation}`,
              e,
              next
            );
          }
      }
  }
  for (const e of b.entries) if (!e.from.length) append([], e.to, e.relation, e);
  return validateCorrespondence({
    formatVersion: 1,
    from: a.from,
    to: b.to,
    sourceEntities: a.sourceEntities,
    targetEntities: b.targetEntities,
    entries
  });
}
function invertCorrespondence(input) {
  const c = validateCorrespondence(input);
  return validateCorrespondence({
    formatVersion: 1,
    from: c.to,
    to: c.from,
    sourceEntities: c.targetEntities,
    targetEntities: c.sourceEntities,
    entries: c.entries.map((e) => ({
      from: e.to,
      to: e.from,
      relation: `inverse(${e.relation})`
    }))
  });
}
function traceEntity(start, throughRevisions, options = {}) {
  const origin = immutable(start);
  revision(origin);
  requireText(origin.entity, "Trace entity");
  const chain = throughRevisions.map(validateCorrespondence), maxRefs = limit(options.maxRefs, 1e5, "maxRefs");
  let expected = origin, current = [origin], count = 1;
  const steps = [];
  for (const relation of chain) {
    if (!sameRevision(expected, relation.from))
      throw new IRError("ir.correspondence-chain", "Trace must follow an ordered, contiguous revision chain");
    for (const ref5 of current)
      if (!relation.sourceEntities.includes(ref5.entity))
        throw new IRError("ir.correspondence", `Unknown traced entity ${ref5.entity}`);
    const ids = new Set(current.map((r) => r.entity)), entries = relation.entries.filter((e) => e.from.some((id) => ids.has(id)));
    const after = /* @__PURE__ */ new Map(), removed = /* @__PURE__ */ new Map();
    for (const entry of entries) {
      for (const target of entry.to) {
        const ref5 = {
          ...relation.to,
          entity: target
        };
        after.set(refKey(ref5), ref5);
      }
      if (!entry.to.length) {
        for (const source of entry.from)
          if (ids.has(source)) {
            const ref5 = {
              ...relation.from,
              entity: source
            };
            removed.set(refKey(ref5), ref5);
          }
      }
    }
    count += after.size;
    if (count > maxRefs) throw new IRBudgetError("trace refs", maxRefs);
    const next = [...after.values()].sort((a, b) => compareText(a.entity, b.entity));
    steps.push({
      from: relation.from,
      to: relation.to,
      before: current,
      after: next,
      removed: [...removed.values()],
      entries
    });
    current = next;
    expected = relation.to;
  }
  return immutable({
    start: origin,
    steps,
    current
  });
}
function traceBack(chain, entity) {
  if (!chain.length) return [entity];
  const last = chain[chain.length - 1];
  const trace = traceEntity({ ...last.to, entity }, [...chain].reverse().map(invertCorrespondence));
  return trace.current.map((r) => r.entity);
}
function correspondencePairs(c) {
  const out = /* @__PURE__ */ new Set(), mappedFrom = /* @__PURE__ */ new Set(), mappedTo = /* @__PURE__ */ new Set();
  for (const e of c.entries)
    for (const from of e.from)
      for (const to of e.to) {
        out.add(`${from} -> ${to}`);
        mappedFrom.add(from);
        mappedTo.add(to);
      }
  for (const id of c.sourceEntities) if (!mappedFrom.has(id)) out.add(`${id} ->`);
  for (const id of c.targetEntities) if (!mappedTo.has(id)) out.add(`-> ${id}`);
  return out;
}
function whyEntity(target, chain, options = {}) {
  const steps = chain.map(validateCorrespondence), maxNodes = limit(options.maxNodes, 1e4, "maxNodes");
  let count = 0;
  const ask = (entity, at, end) => {
    for (let i = end; i >= 0; i--) {
      const step2 = steps[i];
      if (!sameRevision(step2.to, at)) continue;
      const out = [];
      for (const entry of step2.entries) {
        if (!entry.to.includes(entity)) continue;
        if (entry.relation === "retained" && !entry.because?.length) {
          out.push(...entry.from.flatMap((id) => ask(id, step2.from, i - 1)));
          continue;
        }
        if (++count > maxNodes) throw new IRBudgetError("why nodes", maxNodes);
        out.push({
          entity,
          at,
          relation: entry.relation,
          because: entry.because ?? [],
          ...entry.note ? { note: entry.note } : {},
          from: entry.from.flatMap((id) => ask(id, step2.from, i - 1))
        });
      }
      return out;
    }
    return [];
  };
  revision(target);
  return immutable(
    ask(target.entity, { artifact: target.artifact, revision: target.revision }, steps.length - 1)
  );
}

// ../wesen/cw-r5/src/framework/ir/transactions.ts
var Edit = class {
  base;
  #state = "open";
  #view;
  #store;
  #generation;
  #options;
  #entities;
  #relations;
  #operations = [];
  #correspondence = [];
  #prepared;
  #committing = false;
  #publishing = false;
  #rollbackReason;
  constructor(view, store, options = {}) {
    if (!view.adapter.rebuild)
      throw new IRError("ir.capability", `Adapter ${view.adapter.id} is not Rewritable`);
    if (options.verify !== void 0 && typeof options.verify !== "function")
      throw new IRError("ir.acceptance", "Edit verification must be callable");
    if (options.label !== void 0) requireText(options.label, "Edit label");
    store.assertHead(view.artifact);
    this.#view = view;
    this.#store = store;
    this.base = view.artifact;
    this.#generation = store.generation(this.base.id);
    this.#options = Object.freeze({ ...options });
    this.#entities = new Map(view.graph().entities.map((e) => [e.id, e]));
    this.#relations = new Map(view.graph().relations.map((r) => [r.id, r]));
    Object.freeze(this);
  }
  get state() {
    return this.#state;
  }
  /** IRWB-004: how many operations the draft recorded; 0 means preparing it would rebuild the base unchanged. */
  get operationCount() {
    return this.#operations.length + this.#correspondence.length;
  }
  #open() {
    if (this.#state !== "open")
      throw new IRError("ir.edit-state", `Edit is ${this.#state}; mutation requires an open draft`);
  }
  #id(target, where = "draft") {
    const id = typeof target === "string" ? target : target?.entity;
    requireText(id, "Edit entity");
    if (typeof target !== "string" && (target.artifact !== this.base.id || target.revision !== this.base.revision))
      throw new IRError("ir.stale-ref", `Edit entity ${id} refers to another artifact revision`);
    if (where === "base") this.#view.ref(id);
    else if (!this.#entities.has(id)) throw new IRError("ir.entity-missing", `Unknown draft entity ${id}`);
    return id;
  }
  #ref(id) {
    return immutable({
      artifact: this.base.id,
      revision: this.base.revision,
      entity: id
    });
  }
  /** `why` is an already normalized reason: methods validate it before they change the draft. */
  #record(kind, data, why = {}) {
    this.#operations.push(
      immutable({
        kind,
        data: { ...data, ...why }
      })
    );
  }
  insert(entity, reason) {
    this.#open();
    const why = normalizeReason(reason);
    const e = validateEntity(entity);
    if (this.#entities.has(e.id)) throw new IRError("ir.entity", `Entity ${e.id} already exists`);
    this.#entities.set(e.id, e);
    this.#record("insert", { entity: e }, why);
    return this.#ref(e.id);
  }
  replace(target, entity, reason) {
    this.#open();
    const why = normalizeReason(reason);
    const id = this.#id(target), e = validateEntity(entity);
    if (e.id !== id)
      throw new IRError(
        "ir.entity",
        "Replacement preserves entity identity; insert, redirect and remove to rename"
      );
    this.#entities.set(id, e);
    this.#record("replace", { entity: e }, why);
  }
  remove(target, reason) {
    this.#open();
    const why = normalizeReason(reason);
    const id = this.#id(target), removedRelations = [];
    this.#entities.delete(id);
    for (const [key2, r] of this.#relations)
      if (r.from === id || r.to === id) {
        this.#relations.delete(key2);
        removedRelations.push(key2);
      }
    this.#record(
      "remove",
      {
        entity: id,
        removedRelations
      },
      why
    );
  }
  update(target, attributes, reason) {
    this.#open();
    const why = normalizeReason(reason);
    const id = this.#id(target);
    requireRecord(attributes, "Attribute update");
    const snapshot = immutable(attributes), entity = this.#entities.get(id);
    this.#entities.set(
      id,
      validateEntity({
        ...entity,
        attributes: {
          ...entity.attributes,
          ...snapshot
        }
      })
    );
    this.#record(
      "update",
      {
        entity: id,
        attributes: snapshot
      },
      why
    );
  }
  connect(from, relation, to, reason) {
    this.#open();
    const why = normalizeReason(reason);
    const source = this.#id(from), target = this.#id(to), spec = typeof relation === "string" ? { kind: relation } : immutable(relation);
    requireText(spec.kind, "Relation kind");
    if (!Object.hasOwn(this.#view.descriptor.relationKinds, spec.kind))
      throw new IRError("ir.relation", `Undeclared relation ${spec.kind}`);
    let id = spec.id;
    if (id === void 0) {
      const prefix = `${spec.kind}:${source}:${target}`;
      id = prefix;
      let n = 1;
      while (this.#relations.has(id)) id = `${prefix}:${n++}`;
    }
    requireText(id, "Relation ID");
    if (this.#relations.has(id)) throw new IRError("ir.relation", `Relation ${id} already exists`);
    const edge = immutable({
      id,
      kind: spec.kind,
      category: this.#view.descriptor.relationKinds[spec.kind],
      from: source,
      to: target,
      ...spec.order === void 0 ? {} : { order: spec.order },
      ...spec.attributes === void 0 ? {} : { attributes: spec.attributes }
    });
    validateGraph(this.#view.adapter, {
      entities: [...this.#entities.values()],
      relations: [edge],
      roots: []
    });
    this.#relations.set(id, edge);
    this.#record("connect", { relation: edge }, why);
    return id;
  }
  disconnect(target, kindOrReason, to, reason) {
    this.#open();
    const kind = typeof kindOrReason === "string" ? kindOrReason : void 0, why = normalizeReason(typeof kindOrReason === "string" ? reason : kindOrReason);
    const removed = [];
    if (kind === void 0) {
      if (typeof target !== "string" || !this.#relations.has(target))
        throw new IRError("ir.relation", "Unknown relation to disconnect");
      this.#relations.delete(target);
      removed.push(target);
    } else {
      if (!Object.hasOwn(this.#view.descriptor.relationKinds, kind))
        throw new IRError("ir.relation", `Undeclared relation ${kind}`);
      const from = this.#id(target), destination = this.#id(to);
      for (const [id, r] of this.#relations)
        if (r.from === from && r.to === destination && r.kind === kind) {
          this.#relations.delete(id);
          removed.push(id);
        }
      if (!removed.length) throw new IRError("ir.relation", "No matching relation to disconnect");
    }
    this.#record("disconnect", { relations: removed }, why);
  }
  redirectReferences(from, to, options = {}) {
    this.#open();
    const why = normalizeReason(options);
    const source = this.#id(from), target = this.#id(to), direction2 = options.direction ?? "incoming";
    if (!["incoming", "outgoing", "both"].includes(direction2))
      throw new IRError("ir.relation", "Invalid redirect direction");
    const names2 = options.relations ?? Object.entries(this.#view.descriptor.relationKinds).filter(([, category]) => category === "dependency" || category === "binding").map(([name]) => name);
    if (!Array.isArray(names2) || names2.some((k) => !Object.hasOwn(this.#view.descriptor.relationKinds, k)))
      throw new IRError("ir.relation", "Redirect contains an undeclared relation kind");
    const kinds = new Set(names2), changed = [];
    for (const [id, r] of this.#relations) {
      if (!kinds.has(r.kind)) continue;
      const newFrom = direction2 !== "incoming" && r.from === source ? target : r.from, newTo = direction2 !== "outgoing" && r.to === source ? target : r.to;
      if (newFrom !== r.from || newTo !== r.to) {
        this.#relations.set(
          id,
          immutable({
            ...r,
            from: newFrom,
            to: newTo
          })
        );
        changed.push(id);
      }
    }
    this.#record(
      "redirectReferences",
      {
        from: source,
        to: target,
        direction: direction2,
        relations: names2,
        changed
      },
      why
    );
  }
  correspond(from, to, relation = "rewritten", reason) {
    this.#open();
    requireText(relation, "Correspondence relation");
    const sources = (Array.isArray(from) ? from : [from]).map((x) => this.#id(x, "base")), targets = (Array.isArray(to) ? to : [to]).map((x) => this.#id(x));
    if (!sources.length && !targets.length)
      throw new IRError("ir.correspondence", "Empty correspondence has no endpoints");
    const entry = immutable({
      from: sources,
      to: targets,
      relation,
      ...normalizeReason(reason)
    });
    this.#correspondence.push(entry);
    this.#record("correspond", { ...entry });
  }
  preview() {
    return immutable({
      entities: [...this.#entities.values()],
      relations: [...this.#relations.values()],
      roots: this.#view.graph().roots.filter((r) => this.#entities.has(r))
    });
  }
  prepare() {
    if (this.#state === "prepared") return this.#prepared;
    this.#open();
    this.#state = "preparing";
    try {
      this.#store.assertHead(this.base, this.#generation);
      const graph = validateGraph(this.#view.adapter, this.preview());
      const value2 = synchronous(this.#view.adapter.rebuild(this.base.value, graph), "Native IR rebuild");
      const artifact = createIRArtifact(this.#view.adapter, this.base.id, value2), actual = project(this.#view.adapter, artifact.value);
      if (canonical(graph.entities) !== canonical(actual.entities) || canonical(graph.relations) !== canonical(actual.relations))
        throw new IRError(
          "ir.lossy-rebuild",
          "Native rebuild did not round-trip the complete edited logical projection"
        );
      const changes = diffGraphs(
        this.#view.graph(),
        actual,
        revisionRef(this.base),
        revisionRef(artifact),
        this.#operations
      );
      const correspondence = makeCorrespondence(
        changes.from,
        changes.to,
        this.#view.graph().entities.map((e) => e.id),
        actual.entities.map((e) => e.id),
        this.#correspondence
      );
      this.#prepared = immutable({
        artifact,
        changes,
        correspondence,
        diagnostics: [
          {
            severity: "info",
            code: "ir.validated-edit",
            message: `${this.#options.label ?? "Edit"} validated by ${this.#view.adapter.id}@${this.#view.adapter.version}`,
            data: {
              adapter: this.#view.descriptor,
              semanticVerification: this.#options.verify ? "pending" : "not-requested"
            }
          }
        ]
      });
      this.#state = "prepared";
      return this.#prepared;
    } catch (error) {
      this.#state = "failed";
      throw error;
    }
  }
  async commit() {
    if (this.#committing) throw new IRError("ir.edit-state", "A commit is already in progress");
    if (!["open", "prepared"].includes(this.#state))
      throw new IRError("ir.edit-state", `Cannot commit a ${this.#state} edit`);
    this.#committing = true;
    let acceptance;
    try {
      const result = this.prepare();
      this.#state = "preparing";
      this.#store.assertHead(this.base, this.#generation);
      if (this.#options.verify) {
        acceptance = await this.#options.verify(result, this.base);
        if (!acceptance || typeof acceptance.commit !== "function" || typeof acceptance.rollback !== "function")
          throw new IRError(
            "ir.acceptance",
            "Verification must return a semantic acceptance with commit and rollback functions"
          );
      }
      if (this.#state !== "preparing")
        throw new IRError("ir.cancelled", this.#rollbackReason ?? "Edit cancelled during verification");
      this.#publishing = true;
      try {
        publishRevision(this.#store, this.base, result.artifact, acceptance, this.#generation);
      } finally {
        this.#publishing = false;
      }
      this.#state = "committed";
      this.#prepared = immutable({
        ...result,
        diagnostics: [
          ...result.diagnostics,
          {
            severity: "info",
            code: this.#options.verify ? "ir.semantic-accepted" : "ir.committed",
            message: this.#options.verify ? "Semantic acceptance and IR revision committed atomically" : "Validated IR revision committed"
          }
        ]
      });
      return this.#prepared;
    } catch (error) {
      if (acceptance && typeof acceptance.rollback === "function") {
        try {
          syncFunction(acceptance.rollback, "Semantic acceptance rollback");
          synchronous(
            acceptance.rollback(error instanceof Error ? error.message : String(error)),
            "Semantic acceptance rollback"
          );
        } catch (rollbackError) {
          if (this.#state !== "rolled-back") this.#state = "failed";
          throw new AggregateError([error, rollbackError], "IR commit and semantic rollback failed");
        }
      }
      if (this.#state !== "rolled-back") this.#state = "failed";
      throw error;
    } finally {
      this.#committing = false;
    }
  }
  rollback(reason = "Edit rolled back") {
    if (this.#publishing)
      throw new IRError("ir.edit-state", "Cannot roll back reentrantly during atomic publication");
    if (this.#state === "committed")
      throw new IRError("ir.edit-state", "A committed edit cannot be rolled back; start a new revision");
    if (this.#state === "rolled-back") return;
    requireText(reason, "Rollback reason");
    this.#rollbackReason = reason;
    this.#state = "rolled-back";
  }
};

// ../wesen/cw-r5/src/framework/ir/traversal.ts
function relationFilter(view, kinds) {
  if (kinds === void 0) return void 0;
  if (!Array.isArray(kinds) || kinds.some((k) => typeof k !== "string" || !Object.hasOwn(view.descriptor.relationKinds, k)))
    throw new IRError("ir.relation", "Query contains an undeclared relation kind");
  return new Set(kinds);
}
function categories2(view, names2) {
  return Object.entries(view.descriptor.relationKinds).filter(([, c]) => names2.includes(c)).map(([k]) => k);
}
function adjacent(view, target, kinds, direction2) {
  const current = view.ref(target);
  return view.relations(current, direction2).filter((r) => !kinds || kinds.has(r.kind)).map((r) => ({
    ref: view.ref(
      direction2 === "incoming" ? r.from : direction2 === "outgoing" ? r.to : r.from === current.entity ? r.to : r.from
    ),
    via: r
  }));
}
function successors(view, target, kinds) {
  return neighbors(view, target, kinds, "outgoing");
}
function predecessors(view, target, kinds) {
  return neighbors(view, target, kinds, "incoming");
}
function neighbors(view, target, kinds, direction2) {
  const unique2 = /* @__PURE__ */ new Map();
  for (const item of adjacent(
    view,
    target,
    relationFilter(view, typeof kinds === "string" ? [kinds] : kinds),
    direction2
  ))
    unique2.set(item.ref.entity, item.ref);
  return immutable([...unique2.values()]);
}
function children(view, target) {
  return successors(view, target, categories2(view, ["containment"]));
}
function parents(view, target) {
  return predecessors(view, target, categories2(view, ["containment"]));
}
function walk(view, options = {}) {
  const order2 = options.order ?? "pre", direction2 = options.direction ?? "outgoing";
  if (!["pre", "post", "breadth"].includes(order2) || !["incoming", "outgoing", "both"].includes(direction2))
    throw new IRError("ir.walk", "Invalid traversal order/direction");
  const maxNodes = limit(options.maxNodes, 1e4, "maxNodes"), maxDepth = limit(options.maxDepth, 1e4, "maxDepth", true);
  const filter = relationFilter(view, options.relations ?? categories2(view, ["containment"]));
  const seeds = options.roots ? options.roots.map((r) => view.ref(r)) : [...view.graph().roots.map((r) => view.ref(r)), ...view.entities()];
  const visited = /* @__PURE__ */ new Set(), result = [];
  const enter = (ref5, depth, via) => {
    if (depth > maxDepth) throw new IRBudgetError("walk depth", maxDepth);
    if (visited.size >= maxNodes) throw new IRBudgetError("walk nodes", maxNodes);
    visited.add(ref5.entity);
    return {
      ref: ref5,
      entity: view.resolve(ref5),
      depth,
      ...via ? { via } : {}
    };
  };
  for (const seed of seeds) {
    if (visited.has(seed.entity)) continue;
    if (order2 === "breadth") {
      const queue = [enter(seed, 0)];
      for (let i = 0; i < queue.length; i++) {
        const visit = queue[i];
        result.push(visit);
        for (const next of adjacent(view, visit.ref, filter, direction2))
          if (!visited.has(next.ref.entity)) queue.push(enter(next.ref, visit.depth + 1, next.via));
      }
    } else {
      const root = enter(seed, 0), stack = [
        {
          visit: root,
          next: adjacent(view, root.ref, filter, direction2),
          index: 0
        }
      ];
      if (order2 === "pre") result.push(root);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.index >= frame.next.length) {
          if (order2 === "post") result.push(frame.visit);
          stack.pop();
          continue;
        }
        const next = frame.next[frame.index++];
        if (visited.has(next.ref.entity)) continue;
        const visit = enter(next.ref, frame.visit.depth + 1, next.via);
        if (order2 === "pre") result.push(visit);
        stack.push({
          visit,
          next: adjacent(view, visit.ref, filter, direction2),
          index: 0
        });
      }
    }
  }
  return immutable(result);
}
function ancestors(view, target, options = {}) {
  const start = view.ref(target);
  return immutable(
    walk(view, {
      roots: [start],
      relations: categories2(view, ["containment"]),
      direction: "incoming",
      maxNodes: options.maxNodes
    }).filter((v) => v.ref.entity !== start.entity).map((v) => v.ref)
  );
}
function dependencies(view, target, options = {}) {
  const start = view.ref(target), kinds = options.relations ?? categories2(view, ["dependency", "binding"]);
  const maxNodes = limit(options.maxNodes, 1e4, "maxNodes");
  if (options.transitive === false) {
    const result = successors(view, start, kinds).filter((r) => r.entity !== start.entity);
    if (result.length > maxNodes) throw new IRBudgetError("dependency nodes", maxNodes);
    return immutable(result);
  }
  return immutable(
    walk(view, {
      roots: [start],
      relations: kinds,
      maxNodes
    }).filter((v) => v.ref.entity !== start.entity).map((v) => v.ref)
  );
}
function subgraph(view, selection, options = {}) {
  const roots = selection.map((r) => view.ref(r)), closure = options.closure ?? "none", maxNodes = limit(options.maxNodes, 1e4, "maxNodes");
  if (!["none", "dependencies", "connected"].includes(closure))
    throw new IRError("ir.subgraph", "Invalid subgraph closure");
  const kinds = options.relations ?? (closure === "dependencies" ? categories2(view, ["dependency", "binding"]) : void 0);
  const filter = relationFilter(view, kinds);
  const selected = new Set(roots.map((r) => r.entity));
  if (closure !== "none")
    for (const item of walk(view, {
      roots,
      relations: kinds ?? Object.keys(view.descriptor.relationKinds),
      direction: closure === "connected" ? "both" : "outgoing",
      maxNodes
    }))
      selected.add(item.ref.entity);
  if (selected.size > maxNodes) throw new IRBudgetError("subgraph nodes", maxNodes);
  const graph = view.graph(), relations = graph.relations.filter(
    (r) => selected.has(r.from) && selected.has(r.to) && (!filter || filter.has(r.kind))
  );
  const incoming = new Set(relations.filter((r) => r.category === "containment").map((r) => r.to));
  return immutable({
    artifact: revisionRef(view.artifact),
    selection: roots,
    entities: graph.entities.filter((e) => selected.has(e.id)),
    relations,
    roots: [...selected].filter((id) => !incoming.has(id)).sort(compareText)
  });
}

// ../wesen/cw-r5/src/framework/ir/view.ts
var View = class _View {
  artifact;
  adapter;
  descriptor;
  capabilities;
  #graph;
  #entities;
  #store;
  constructor(artifact, adapter, store, graph) {
    this.adapter = defineAdapter(adapter);
    this.artifact = validateIRArtifact(this.adapter, artifact);
    const retained = store.get({
      artifact: this.artifact.id,
      revision: this.artifact.revision
    });
    if (retained !== this.artifact && canonical(retained) !== canonical(this.artifact))
      throw new IRError("ir.revision", "View artifact differs from its retained revision");
    this.#store = store;
    this.#graph = graph ?? project(this.adapter, this.artifact.value);
    this.#entities = new Map(this.#graph.entities.map((e) => [e.id, e]));
    this.descriptor = describeAdapter(this.adapter);
    this.capabilities = this.descriptor.capabilities;
    Object.freeze(this);
  }
  ref(target) {
    const id = typeof target === "string" ? target : target?.entity;
    requireText(id, "Entity reference");
    if (typeof target !== "string" && (target.artifact !== this.artifact.id || target.revision !== this.artifact.revision))
      throw new IRError("ir.stale-ref", `Entity reference ${id} belongs to another artifact revision`);
    if (!this.#entities.has(id))
      throw new IRError("ir.entity-missing", `Unknown entity ${id} in ${this.artifact.id}`);
    return immutable({
      artifact: this.artifact.id,
      revision: this.artifact.revision,
      entity: id
    });
  }
  entities() {
    return immutable(this.#graph.entities.map((e) => this.ref(e.id)));
  }
  resolve(target) {
    return this.#entities.get(this.ref(target).entity);
  }
  describe(target) {
    const value2 = immutable(
      synchronous(this.adapter.describe(this.artifact.value, this.ref(target).entity), "Entity description")
    );
    requireText(value2.label, "Entity description label");
    return value2;
  }
  relations(target, direction2 = "both") {
    if (!["incoming", "outgoing", "both"].includes(direction2))
      throw new IRError("ir.relation", "Invalid relation direction");
    if (target === void 0) return this.#graph.relations;
    const id = this.ref(target).entity;
    return Object.freeze(
      this.#graph.relations.filter(
        (r) => direction2 !== "incoming" && r.from === id || direction2 !== "outgoing" && r.to === id
      )
    );
  }
  operation(target) {
    const id = this.ref(target).entity;
    if (!this.adapter.operation) return void 0;
    const value2 = synchronous(this.adapter.operation(this.artifact.value, id), "Operation projection");
    if (value2 === void 0) return void 0;
    const operation = immutable(value2);
    requireText(operation.name, "Operation name");
    if (!Array.isArray(operation.operands))
      throw new IRError("ir.operation", "Operation operands must be an ordered entity list");
    operation.operands.forEach((id2) => this.ref(id2));
    return operation;
  }
  walk(options) {
    return walk(this, options);
  }
  children(target) {
    return children(this, target);
  }
  parents(target) {
    return parents(this, target);
  }
  successors(target, relation) {
    return successors(this, target, relation);
  }
  predecessors(target, relation) {
    return predecessors(this, target, relation);
  }
  ancestors(target, options) {
    return ancestors(this, target, options);
  }
  dependencies(target, options) {
    return dependencies(this, target, options);
  }
  subgraph(selection, options) {
    return subgraph(this, selection, options);
  }
  find(predicate) {
    if (typeof predicate !== "function") throw new IRError("ir.query", "Find requires a predicate");
    return immutable(
      this.#graph.entities.filter((e) => {
        const answer = synchronous(predicate(e, this.ref(e.id)), "Find predicate");
        if (typeof answer !== "boolean")
          throw new IRError("ir.query", "Find predicates must return a boolean");
        return answer;
      }).map((e) => this.ref(e.id))
    );
  }
  graph() {
    return this.#graph;
  }
  serialize() {
    if (!this.adapter.serialize)
      throw new IRError("ir.capability", `Adapter ${this.adapter.id} is not Serializable`);
    const value2 = synchronous(this.adapter.serialize(this.artifact.value), "IR serialization");
    if (typeof value2 !== "string") throw new IRError("ir.serialize", "Serializer must return text");
    return value2;
  }
  visualize(selection = this.entities()) {
    if (!this.adapter.visualize)
      throw new IRError("ir.capability", `Adapter ${this.adapter.id} is not Visualizable`);
    const value2 = immutable(
      synchronous(
        this.adapter.visualize(
          this.artifact.value,
          selection.map((r) => this.ref(r).entity)
        ),
        "IR visualization"
      )
    );
    requireText(value2.kind, "Visualization kind");
    return value2;
  }
  beginEdit(options) {
    return new Edit(this, this.#store, options);
  }
  at(artifact) {
    return new _View(artifact, this.adapter, this.#store);
  }
};
function openIR(artifact, adapter, store = new IRStore()) {
  const captured2 = defineAdapter(adapter), snapshot = validateIRArtifact(captured2, artifact), graph = project(captured2, snapshot.value);
  store.retain(snapshot);
  return new View(snapshot, captured2, store, graph);
}

// ../wesen/cw-r5/src/framework/ir/derivation.ts
var RELATIONS = /* @__PURE__ */ new Set(["modified", "merged", "split", "inserted", "removed", "retained"]);
var GUARD = "guard:";
var text = (value2, label) => (requireText(value2, label), value2);
var texts = (value2, label) => {
  if (!Array.isArray(value2)) throw new IRError("ir.derivation", `${label} must be an array`);
  value2.forEach((v) => text(v, label));
  return immutable([...new Set(value2)]);
};
var by = (value2) => {
  if (!value2 || typeof value2 !== "object") throw new IRError("ir.derivation", "A step needs `by`");
  if ("rule" in value2) {
    text(value2.rule, "Step rule");
    if (value2.table !== void 0) text(value2.table, "Step rule table");
    return immutable({
      rule: value2.rule,
      ...value2.table ? { table: value2.table } : {}
    });
  }
  return immutable({ decision: text(value2.decision, "Step decision") });
};
function makeDerivation(label, steps) {
  requireText(label, "Derivation label");
  if (!Array.isArray(steps)) throw new IRError("ir.derivation", "Derivation steps must be an array");
  return immutable({
    formatVersion: 1,
    label,
    steps: steps.map((s) => {
      if (!s || typeof s !== "object") throw new IRError("ir.derivation", "A step must be an object");
      if (!RELATIONS.has(s.relation))
        throw new IRError("ir.derivation", `Unknown step relation ${String(s.relation)}`);
      if (s.note !== void 0) text(s.note, "Step note");
      return {
        by: by(s.by),
        consumes: texts(s.consumes, "Step consumes"),
        produces: texts(s.produces, "Step produces"),
        premises: texts(s.premises, "Step premises"),
        relation: s.relation,
        ...s.note ? { note: s.note } : {}
      };
    })
  });
}
function byText(value2) {
  return "rule" in value2 ? `${value2.table ? value2.table + "/" : ""}${value2.rule}` : `decision:${value2.decision}`;
}
function validateDerivation(derivation, sourceEntities, targetEntities) {
  const source = new Set(sourceEntities), target = new Set(targetEntities), produced = new Set(derivation.steps.flatMap((s) => s.produces)), consumed = new Set(derivation.steps.flatMap((s) => s.consumes));
  derivation.steps.forEach((step2, i) => {
    if (!step2.consumes.length && !step2.produces.length)
      throw new IRError(
        "ir.derivation",
        `Step ${i} (${byText(step2.by)}) names no site: a step records what it consumed and produced`
      );
    for (const id of step2.consumes)
      if (!source.has(id) && !produced.has(id))
        throw new IRError(
          "ir.derivation",
          `Step ${i} (${byText(step2.by)}) consumes ${id}, which is in neither the input revision nor this derivation`
        );
    for (const id of step2.produces)
      if (!target.has(id) && !source.has(id) && !consumed.has(id))
        throw new IRError(
          "ir.derivation",
          `Step ${i} (${byText(step2.by)}) produces ${id}, which is in neither the output revision nor this derivation`
        );
  });
  return derivation;
}
function stepEntries(derivation, source, target) {
  const groups = /* @__PURE__ */ new Map();
  const group = (from) => {
    const key2 = canonical(from);
    let g = groups.get(key2);
    if (!g)
      groups.set(
        key2,
        g = { from, to: /* @__PURE__ */ new Set(), because: /* @__PURE__ */ new Set(), notes: /* @__PURE__ */ new Map(), relation: derivation.label }
      );
    return g;
  };
  const noteOf = (g) => [...g.notes].sort(([a], [b]) => compareText(a, b)).map(([, note]) => note).filter((note, i, all2) => all2.indexOf(note) === i).join(" > ");
  for (const step2 of derivation.steps) {
    const antecedent = step2.consumes[0];
    if (antecedent === void 0 || !source.has(antecedent)) continue;
    const from = [antecedent];
    const produced = step2.produces.filter((id) => target.has(id));
    const fresh = produced.filter((id) => !source.has(id));
    const survived = from.filter((id) => target.has(id));
    if (fresh.length) {
      const g2 = group(from);
      for (const id of [...produced, ...survived]) g2.to.add(id);
      for (const p of step2.premises) if (!p.startsWith(GUARD)) g2.because.add(p);
      for (const id of produced) if (step2.note && !g2.notes.has(id)) g2.notes.set(id, step2.note);
      continue;
    }
    if (step2.relation === "merged" && produced.length) {
      const g2 = group(from);
      for (const id of produced) g2.to.add(id);
      for (const p of step2.premises) if (!p.startsWith(GUARD)) g2.because.add(p);
      for (const id of produced) if (step2.note && !g2.notes.has(id)) g2.notes.set(id, step2.note);
      g2.relation = "merged";
      continue;
    }
    if (step2.relation !== "removed") continue;
    const gone = from.filter((id) => !target.has(id));
    if (!gone.length || produced.length) continue;
    const g = group(gone);
    for (const p of step2.premises) if (!p.startsWith(GUARD)) g.because.add(p);
    for (const id of gone) if (step2.note && !g.notes.has(id)) g.notes.set(id, step2.note);
  }
  return [...groups.values()].filter((g) => g.to.size || g.from.some((id) => !target.has(id))).map((g) => ({
    from: [...g.from].sort(compareText),
    to: [...g.to].sort(compareText),
    relation: g.to.size ? g.relation : "removed",
    ...g.because.size ? { because: [...g.because].sort(compareText) } : {},
    ...g.notes.size ? { note: noteOf(g) } : {}
  }));
}
function correspondenceFromDerivation(derivation, from, to, sourceEntities, targetEntities, options = {}) {
  const coverage = options.coverage ?? "partial";
  if (!["partial", "nonempty", "source", "target", "both"].includes(coverage))
    throw new IRError("ir.derivation", `Unknown coverage policy ${coverage}`);
  const entries = stepEntries(derivation, new Set(sourceEntities), new Set(targetEntities));
  const c = makeCorrespondence(from, to, sourceEntities, targetEntities, entries);
  const failure = checkCoverage(coverage === "nonempty" ? { ...c, entries } : c, coverage);
  if (failure === "empty")
    throw new IRError(
      "ir.derivation",
      `The derivation maps nothing${derivation.steps.length ? ` (${derivation.steps.length} steps, none of them a mapping)` : " (no steps)"}: coverage 'nonempty' is not met`
    );
  if (failure === "source")
    throw new IRError("ir.derivation", "The derivation does not cover every source entity");
  if (failure === "target")
    throw new IRError("ir.derivation", "The derivation does not cover every target entity");
  return c;
}
function locality(step2, input, policy) {
  if (step2.relation !== "modified" || !step2.consumes.length) return "other";
  const site = new Set(step2.consumes);
  for (const premise of step2.premises) {
    if (premise.startsWith(GUARD) || premise.startsWith("fact:")) continue;
    if (policy === "scoped" ? site.has(premise) : input.has(premise)) continue;
    return "structural";
  }
  return "local";
}
function inPlaceInput(derivation, sourceEntities) {
  const input = new Set(sourceEntities);
  for (const step2 of derivation.steps)
    if ("rule" in step2.by || "decision" in step2.by && step2.by.decision === "rebuild")
      for (const id of step2.produces) input.add(id);
  return input;
}

// ../wesen/cw-r5/src/framework/ir/attribution.ts
function creditLink(link, before, after) {
  const correspondence = validateCorrespondence(link.correspondence);
  const into = /* @__PURE__ */ new Map();
  for (const entry of correspondence.entries)
    for (const target of entry.to) into.set(target, [...into.get(target) ?? [], entry]);
  const groupOf = (id) => {
    if (before.sites.has(id)) return id;
    if (!after.sites.has(id)) return id;
    for (const entry of into.get(id) ?? [])
      if (entry.from.length === 1 && before.sites.has(entry.from[0])) return entry.from[0];
    return id;
  };
  const groups = /* @__PURE__ */ new Map();
  const group = (id) => {
    const key2 = groupOf(id);
    let g = groups.get(key2);
    if (!g)
      groups.set(
        key2,
        g = {
          before: 0,
          after: 0,
          sites: /* @__PURE__ */ new Set(),
          keys: /* @__PURE__ */ new Set(),
          notes: /* @__PURE__ */ new Set(),
          because: /* @__PURE__ */ new Set()
        }
      );
    g.sites.add(id);
    return g;
  };
  for (const [site, n] of before.weights) group(site).before += n;
  for (const [site, n] of after.weights) group(site).after += n;
  for (const record2 of link.names)
    for (const id of record2.entities) {
      if (!before.sites.has(id) && !after.sites.has(id)) continue;
      const g = group(id);
      g.keys.add(record2.key);
      if (record2.note !== void 0) g.notes.add(record2.note);
      for (const b of record2.because) g.because.add(b);
      if (after.sites.has(id) && !before.sites.has(id)) {
        const steps = (link.derivation?.steps ?? []).filter((s) => s.produces.includes(id));
        for (const s of steps) {
          if (s.note !== void 0) g.notes.add(s.note);
          for (const p of s.premises) if (!p.startsWith("guard:")) g.because.add(p);
        }
        if (!link.derivation)
          for (const entry of into.get(id) ?? []) {
            if (entry.note !== void 0) g.notes.add(entry.note);
            for (const b of entry.because ?? []) g.because.add(b);
          }
      }
    }
  return [...groups].map(([key2, g]) => ({
    key: key2,
    sites: [...g.sites].sort(),
    before: g.before,
    after: g.after,
    keys: [...g.keys].sort(),
    notes: [...g.notes].sort(),
    because: [...g.because].sort()
  }));
}
function provenanceLabels(chain) {
  const links = chain.map(({ pass, correspondence }) => ({
    pass,
    into: /* @__PURE__ */ new Map(),
    correspondence: validateCorrespondence(correspondence)
  }));
  for (const link of links)
    for (const entry of link.correspondence.entries)
      for (const target of entry.to) link.into.set(target, [...link.into.get(target) ?? [], entry]);
  const memo = /* @__PURE__ */ new Map();
  return (entity) => {
    let label = memo.get(entity);
    if (label !== void 0 || memo.has(entity)) return label;
    let current = entity;
    label = void 0;
    for (let i = links.length - 1; i >= 0; i--) {
      const link = links[i], entries = link.into.get(current) ?? [];
      const entry = entries.find((e) => e.from.includes(current)) ?? entries.find((e) => e.to.includes(current));
      if (!entry) break;
      if (entry.from.includes(current)) continue;
      label = link.pass;
      break;
    }
    memo.set(entity, label);
    return label;
  };
}

// ../wesen/cw-r5/src/framework/ir/readers.ts
var readers = /* @__PURE__ */ new WeakMap();
function readIR(view) {
  const previous = readers.get(view);
  if (previous) return previous;
  const reader = Object.freeze({
    artifact: view.artifact,
    adapter: view.adapter,
    descriptor: view.descriptor,
    capabilities: view.capabilities,
    ref: view.ref.bind(view),
    entities: view.entities.bind(view),
    resolve: view.resolve.bind(view),
    describe: view.describe.bind(view),
    relations: view.relations.bind(view),
    operation: view.operation.bind(view),
    walk: view.walk.bind(view),
    children: view.children.bind(view),
    parents: view.parents.bind(view),
    successors: view.successors.bind(view),
    predecessors: view.predecessors.bind(view),
    ancestors: view.ancestors.bind(view),
    dependencies: view.dependencies.bind(view),
    subgraph: view.subgraph.bind(view),
    find: view.find.bind(view),
    graph: view.graph.bind(view),
    serialize: view.serialize.bind(view),
    visualize: view.visualize.bind(view)
  });
  readers.set(view, reader);
  return reader;
}

// ../wesen/cw-r5/src/framework/passes/define-pass.ts
var PassError = class extends Error {
  constructor(code, message, evidence) {
    super(`[${code}] ${message}`);
    this.code = code;
    this.evidence = evidence;
    this.name = "PassError";
  }
};
var glob = (patterns, kind) => patterns.some((p) => p.endsWith("*") ? kind.startsWith(p.slice(0, -1)) : p === kind);
function undeclaredWrites(writes, changes) {
  const out = /* @__PURE__ */ new Set();
  for (const c of changes.entities)
    for (const e of [c.before, c.after])
      if (e && !glob(writes.entities, e.kind)) out.add(`${c.kind} entity ${c.entity} (${e.kind})`);
  for (const c of changes.relations)
    for (const r of [c.before, c.after])
      if (r && !glob(writes.relations, r.kind)) out.add(`${c.kind} relation ${c.relation} (${r.kind})`);
  return [...out].sort();
}
function semanticCorrespondence(c, id = "entities", relation = "generic-ir-edit", universe = {}) {
  if (universe.source || universe.target) {
    const keep = (ids, within2) => {
      if (!within2) return ids;
      const set = new Set(within2);
      return ids.filter((x) => set.has(x));
    };
    c = {
      ...c,
      sourceEntities: keep(c.sourceEntities, universe.source),
      targetEntities: keep(c.targetEntities, universe.target),
      entries: c.entries.map((e) => ({ ...e, from: keep(e.from, universe.source), to: keep(e.to, universe.target) })).filter((e) => e.from.length || e.to.length)
    };
  }
  return {
    id,
    from: { artifact: c.from.artifact, revision: c.from.revision },
    to: { artifact: c.to.artifact, revision: c.to.revision },
    relation,
    sourceEntities: c.sourceEntities,
    targetEntities: c.targetEntities,
    entities: c.entries.map((e) => ({ from: e.from, to: e.to })),
    evidence: {
      formatVersion: c.formatVersion,
      relations: c.entries.map((e) => e.relation),
      sourceEntities: c.sourceEntities,
      targetEntities: c.targetEntities
    }
  };
}
function prepareNative(pass, view, produced, id, lazy = false) {
  const after = createIRArtifact(pass.adapter, id, produced.native);
  const afterView = openIR(after, pass.adapter);
  const changes = diff(view, afterView);
  if (produced.derivation && produced.correspondence)
    throw new PassError("badResult", "A result gives a derivation or correspondence entries, not both");
  const complete = () => completeCorrespondence(view, afterView, produced);
  let correspondence = lazy ? void 0 : complete();
  const edits = produced.edits ?? changes.entities.length;
  return {
    after,
    changes,
    get correspondence() {
      return correspondence ??= complete();
    },
    edits,
    ...produced.derivation ? { derivation: produced.derivation } : {}
  };
}
function prepareCross(pass, view, produced, id, lazy) {
  if (!produced || typeof produced !== "object" || !("output" in produced))
    throw new PassError("badResult", `Pass ${pass.id}: a cross-IR prepare returns { output, outputId }`);
  if (produced.derivation && produced.correspondence)
    throw new PassError("badResult", "A result gives a derivation or correspondence entries, not both");
  if (!produced.derivation && !produced.correspondence)
    throw new PassError(
      "badResult",
      `Pass ${pass.id}: a cross-IR result needs correspondence entries or a derivation`
    );
  const adapter = defineAdapter(pass.to.adapter);
  const value2 = lazy ? immutable(produced.output) : produced.output;
  let artifact;
  const materialize = () => artifact ??= createIRArtifact(adapter, id, value2);
  const after = lazy ? deferredRecord(
    { id, kind: adapter.kind, schemaVersion: adapter.schemaVersion, value: value2 },
    materialize
  ) : materialize();
  let sourceEntities;
  let targetEntities;
  const source = () => sourceEntities ??= Object.freeze(
    view().graph().entities.map((e) => e.id)
  );
  const target = () => targetEntities ??= Object.freeze(
    project(adapter, lazy ? value2 : materialize().value).entities.map((e) => e.id)
  );
  const complete = () => buildCorrespondence(view().artifact, materialize(), source(), target(), produced);
  const correspondence = lazy ? deferredRecord(
    {
      // A spanning check can name the endpoints without completing the internal correspondence.
      get sourceEntities() {
        return source();
      },
      get targetEntities() {
        return target();
      }
    },
    complete
  ) : complete();
  return { after, materialize, correspondence, edits: produced.edits ?? 0, derivation: produced.derivation };
}
function completeCorrespondence(sourceView, targetView, produced) {
  return buildCorrespondence(
    sourceView.artifact,
    targetView.artifact,
    sourceView.graph().entities.map((e) => e.id),
    targetView.graph().entities.map((e) => e.id),
    produced
  );
}
function buildCorrespondence(before, after, source, target, produced) {
  const from = { artifact: before.id, revision: before.revision };
  const to = { artifact: after.id, revision: after.revision };
  return produced.derivation ? correspondenceFromDerivation(
    validateDerivation(produced.derivation, source, target),
    from,
    to,
    source,
    target,
    { coverage: produced.coverage }
  ) : makeCorrespondence(from, to, source, target, produced.correspondence ?? []);
}
function deferredRecord(stage, materialize) {
  const target = {};
  let ready = false;
  const finish = () => {
    if (!ready) {
      Object.freeze(Object.assign(target, materialize()));
      ready = true;
    }
    return target;
  };
  return new Proxy(target, {
    get: (target2, key2) => Reflect.get(ready || !Object.hasOwn(stage, key2) ? finish() : stage, key2),
    has: (_target, key2) => Reflect.has(finish(), key2),
    ownKeys: () => Reflect.ownKeys(finish()),
    getOwnPropertyDescriptor: (_target, key2) => Reflect.getOwnPropertyDescriptor(finish(), key2),
    isExtensible: () => Reflect.isExtensible(finish()),
    preventExtensions: () => Reflect.preventExtensions(finish()),
    set: () => false,
    deleteProperty: () => false,
    setPrototypeOf: () => false,
    defineProperty: (_target, key2, desc) => Reflect.defineProperty(finish(), key2, desc)
  });
}
function enforceWrites(pass, changes) {
  const undeclared = undeclaredWrites(pass.writes, changes);
  if (undeclared.length)
    throw new PassError("undeclaredWrite", `Pass ${pass.id} changed kinds it did not declare in writes`, {
      undeclared: undeclared.slice(0, 20)
    });
}
function discardEvidence(prepared, reason) {
  if (!prepared || prepared.execution.status === "accepted") return;
  prepared.rollback(reason);
}
var release = (held, reason) => held && "execution" in held ? discardEvidence(held, reason) : held?.rollback(reason);
function publishAccepted(pass, store, base2, after, held, generation) {
  const acceptance = held && {
    commit: () => void held.commit(),
    rollback: (reason) => held.rollback(reason)
  };
  if (!store) {
    held?.commit();
    return;
  }
  try {
    store.publish(after, {
      ...base2 ? { base: base2, generation } : {},
      ...acceptance ? { acceptance } : {}
    });
  } catch (e) {
    release(held, `Pass ${pass.id} was not published: ${e.message}`);
    throw e;
  }
}

// ../wesen/cw-r5/src/framework/check/evidence.ts
var RANK = { declared: 0, sampled: 1, proved: 2 };
var PRIORITY = { unknown: 0, holds: 1, fails: 2 };
var strongest = (a, b) => RANK[a] >= RANK[b] ? a : b;
var weakest = (a, b) => RANK[a] <= RANK[b] ? a : b;
function strengthOfMethod(method) {
  switch (method) {
    case "exact":
    case "exhaustive":
    case "proof":
    case "proved":
    case "checked-exact":
    case "symbolic":
      return "proved";
    case "declared":
      return "declared";
    default:
      return "sampled";
  }
}
var union = (lists) => [...new Set(lists.flat())];
function all(claim2, ...parts) {
  const failing = parts.filter((p) => p.verdict === "fails"), open = parts.filter((p) => p.verdict === "unknown");
  const verdict = failing.length ? "fails" : open.length ? "unknown" : "holds";
  const deciding = failing.length ? failing : open.length ? open : parts;
  const strength = !deciding.length ? "proved" : failing.length ? deciding.map((p) => p.strength).reduce(strongest) : deciding.map((p) => p.strength).reduce(weakest);
  const reason = verdict === "holds" ? void 0 : deciding.find((p) => p.reason)?.reason;
  return {
    claim: claim2,
    verdict,
    strength,
    method: "all",
    premises: union(parts.map((p) => p.premises)),
    parts,
    ...reason !== void 0 ? { reason } : {}
  };
}
function either(claim2, ...parts) {
  let best;
  for (const part of parts) {
    if (!best || PRIORITY[part.verdict] > PRIORITY[best.verdict] || part.verdict === best.verdict && RANK[part.strength] > RANK[best.strength])
      best = part;
  }
  return {
    claim: claim2,
    verdict: best?.verdict ?? "unknown",
    strength: best?.strength ?? "declared",
    method: "either",
    premises: union(parts.map((p) => p.premises)),
    parts,
    ...best?.reason !== void 0 ? { reason: best.reason } : {}
  };
}
function firstDecided(id, ...checks) {
  return {
    id,
    version: checks.map((c) => `${c.id}@${c.version}`).join("|"),
    run(ctx) {
      return drive(
        function* () {
          const tried = [];
          for (const c of checks) {
            const e = yield* wait(c.run(ctx));
            tried.push(e);
            if (e.verdict !== "unknown") return { ...e, claim: id, parts: tried };
          }
          const last = tried.at(-1);
          return {
            claim: id,
            verdict: "unknown",
            strength: last?.strength ?? "declared",
            method: "first-decided",
            premises: union(tried.map((e) => e.premises)),
            parts: tried,
            reason: tried.map((e) => `${e.claim}: ${e.reason ?? "unknown"}`).join("; ") || "no check"
          };
        }()
      );
    }
  };
}
function byParts(id, parts, check, unit) {
  return {
    id,
    version: `${check.id}@${check.version}/${unit}`,
    run(ctx) {
      return drive(
        function* () {
          const each = [];
          for (const p of parts(ctx)) each.push(yield* wait(check.run([ctx, p])));
          const counts = {
            unit,
            holds: each.filter((e) => e.verdict === "holds").length,
            fails: each.filter((e) => e.verdict === "fails").length,
            unknown: each.filter((e) => e.verdict === "unknown").length
          };
          return { ...all(id, ...each), method: `by-${unit}`, counts };
        }()
      );
    }
  };
}
function declared(claim2, verdict, reason) {
  return {
    claim: claim2,
    verdict,
    strength: "declared",
    method: "declared",
    premises: [],
    ...reason !== void 0 ? { reason } : {}
  };
}

// ../wesen/cw-r5/src/framework/check/application.ts
var Publication = class {
  held = [];
  rolledBack;
  hold(prepared) {
    if (this.rolledBack !== void 0) discardEvidence(prepared, this.rolledBack);
    else this.held.push(prepared);
  }
  get size() {
    return this.held.length;
  }
  /** The prepared executions held, in the order they were verified. */
  get prepared() {
    return this.held;
  }
  commit() {
    for (const p of this.held) if (p.execution.status !== "accepted") p.commit();
  }
  rollback(reason) {
    if (this.rolledBack !== void 0) return;
    this.rolledBack = reason;
    for (const p of this.held) discardEvidence(p, reason);
  }
};
var counted = (e) => e && typeof e.agree === "number" ? { counts: { unit: "case", holds: e.agree, fails: e.disagree, unknown: e.inconclusive } } : {};
function evidenceOf(claim2, answer) {
  if (answer && "strength" in answer) return { ...answer, claim: answer.claim ?? claim2 };
  const r = answer ?? { ok: false };
  const ev = r.evidence;
  const verdict = r.ok ? "holds" : ev?.status === "inconclusive" ? "unknown" : "fails";
  const witness = verdict === "fails" ? ev?.problems?.[0] ?? ev?.counterexamples?.[0] : void 0;
  return {
    claim: claim2,
    verdict,
    strength: strengthOfMethod(ev?.method),
    method: ev?.method ?? "function",
    premises: [],
    ...counted(ev),
    ...witness !== void 0 ? { witness } : {},
    ...r.reason !== void 0 && verdict !== "holds" ? { reason: r.reason } : {},
    ...r.evidence !== void 0 ? { detail: r.evidence } : {}
  };
}
function fromDifferential(claim2, e) {
  return {
    claim: claim2,
    verdict: e.verdict,
    strength: e.strength,
    method: e.method,
    premises: e.premises,
    ...e.counts ? { counts: e.counts } : {},
    ...e.witness !== void 0 ? { witness: e.witness } : {},
    ...e.verdict !== "holds" && e.reason !== void 0 ? { reason: e.reason } : {},
    detail: e
  };
}
function ensuresContext(app) {
  return {
    before: app.before,
    candidate: app.candidate,
    relation: app.spelling,
    params: app.params,
    inputs: app.inputs,
    origin: app.origin,
    facts: app.facts,
    claimed: app.relation,
    get correspondence() {
      return app.correspondence;
    }
  };
}
function functionCheck(e, version) {
  function* run2(app) {
    return evidenceOf(e.id, yield* wait(e.check(ensuresContext(app))));
  }
  return { id: e.id, version, run: (app) => drive(run2(app)) };
}
function fromCheckEvidence(c) {
  const status = c.evidence?.status;
  const verdict = c.ok ? "holds" : status === "inconclusive" ? "unknown" : "fails";
  return {
    claim: c.definition.id,
    verdict,
    strength: strengthOfMethod(c.assurance),
    method: `${c.phase}:${c.assurance}`,
    premises: [],
    ...counted(c.evidence),
    ...verdict !== "holds" ? { reason: c.reason } : {},
    detail: c.evidence
  };
}
var invocations = /* @__PURE__ */ new WeakMap();
var declaredEntities = (type, artifact) => type?.entities?.(artifact.value);
var countedShare = (parts) => {
  const counted2 = parts.filter((p) => p.counts);
  return counted2.length === 1 ? { counts: counted2[0].counts } : {};
};
function* contractSteps(def, app, options = {}) {
  const manager = app.manager;
  if (!manager) throw new Error(`Contract ${def.id} needs an analysis manager`);
  const bound = options.bind?.(app) ?? app.ports(def);
  const c = options.correspondence?.(app) ?? app.correspondence;
  const required = def.correspondence.length ? def.correspondence.map(
    (req) => semanticCorrespondence(
      c,
      req.id,
      req.relation,
      app.cross ? {
        source: declaredEntities(def.inputs[req.from], bound.inputs[req.from]),
        target: declaredEntities(def.outputs[req.to], bound.outputs[req.to])
      } : void 0
    )
  ) : [semanticCorrespondence(c)];
  const n = (invocations.get(manager) ?? 0) + 1;
  invocations.set(manager, n);
  const invocationId = `check:${def.id}:${n}`;
  let prepared;
  try {
    prepared = yield* manager.verifyTransformationSteps(
      bound.inputs,
      bound.outputs,
      def,
      required,
      { deferCommit: true, invocationId }
    );
  } catch (error) {
    const execution = manager.snapshot().executions.find((x) => x.invocationId === invocationId);
    if (!execution) throw error;
    const parts2 = execution.checks.map(fromCheckEvidence);
    const e = all(def.id, ...parts2);
    return {
      evidence: {
        ...e,
        ...countedShare(parts2),
        method: "contract",
        // a check that threw before recording itself still rejects the contract
        ...e.verdict === "holds" ? { verdict: "fails", strength: "sampled" } : {},
        reason: e.reason ?? error.message,
        detail: { execution: execution.id, status: execution.status }
      },
      error
    };
  }
  app.publication.hold(prepared);
  const parts = prepared.execution.checks.map(fromCheckEvidence);
  return {
    evidence: {
      ...all(def.id, ...parts),
      ...countedShare(parts),
      method: "contract",
      detail: { execution: prepared.execution.id, status: prepared.execution.status }
    },
    prepared
  };
}
var isTally = (d) => !!d && typeof d === "object" && typeof d.agree === "number";
function tallyOf(e) {
  if (!e) return void 0;
  if (isTally(e.detail)) return e.detail;
  for (const p of e.parts ?? []) {
    const found = tallyOf(p);
    if (found) return found;
  }
  return void 0;
}

// ../wesen/cw-r5/src/framework/core/types.ts
function task(id, pass, params) {
  return { id, pass, params };
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ../wesen/cw-r5/src/framework/core/query.ts
function idOf(target) {
  return typeof target === "string" ? target : "id" in target ? target.id : target.artifact;
}
function revisionOf2(target) {
  return typeof target === "string" ? void 0 : target.revision;
}
function key(ref5) {
  return `${ref5.artifact}@${ref5.revision}`;
}
var Queries = class {
  constructor(database, runId) {
    this.database = database;
    this.runId = runId;
  }
  invocations(target) {
    return this.database.invocations.filter(
      (i) => (!this.runId || i.runId === this.runId) && (!target || i.taskId === idOf(target) && (!revisionOf2(target) || i.output?.revision === revisionOf2(target)))
    );
  }
  artifact(target) {
    const id = idOf(target);
    const revision2 = revisionOf2(target) ?? this.invocations(target).at(-1)?.output?.revision;
    return this.database.artifacts.find((a) => a.id === id && a.revision === revision2);
  }
  why(target) {
    const invocation = this.invocations(target).at(-1);
    if (!invocation) return void 0;
    const source = invocation.cache.originInvocation ? this.database.invocations.find((i) => i.id === invocation.cache.originInvocation) : void 0;
    return {
      artifact: this.artifact(target) ?? null,
      invocation,
      originalInvocation: source ?? null,
      sourceInputs: this.sourceInputs(target),
      derivations: this.database.derivations.filter((d) => d.invocationId === invocation.id),
      decisions: this.ancestors(target).flatMap(
        (i) => i.decisions.map((d) => ({ taskId: i.taskId, invocationId: i.id, ...d }))
      )
    };
  }
  explainCache(target) {
    return this.invocations(target).map((i) => ({
      invocationId: i.id,
      runId: i.runId,
      taskId: i.taskId,
      ...i.cache
    }));
  }
  history(target) {
    return this.database.invocations.filter((i) => i.taskId === idOf(target));
  }
  alternatives(target) {
    return this.ancestors(target).flatMap(
      (i) => i.decisions.filter((d) => d.alternatives).map((d) => ({ taskId: i.taskId, invocationId: i.id, ...d }))
    );
  }
  ancestors(target) {
    const root = this.invocations(target).at(-1);
    if (!root) return [];
    const seen = /* @__PURE__ */ new Set();
    const output = [];
    const visit = (i) => {
      if (seen.has(i.id)) return;
      seen.add(i.id);
      output.push(i);
      for (const taskId of i.requests) {
        const child = this.database.invocations.findLast((j) => j.runId === i.runId && j.taskId === taskId);
        if (child) visit(child);
      }
    };
    visit(root);
    return output;
  }
  dependencies(target) {
    const invocations2 = this.ancestors(target);
    return invocations2.flatMap(
      (i) => i.dependencies.map((d) => ({ consumer: i.taskId, invocationId: i.id, dependency: d }))
    );
  }
  sourceInputs(target) {
    return Object.fromEntries(
      this.ancestors(target).flatMap(
        (i) => i.dependencies.filter((d) => d.type === "input").map((d) => [d.key, d.value])
      )
    );
  }
  /** Trace a named entity backward across explicit correspondences, retaining split/merge edges. */
  lineage(target) {
    const seen = /* @__PURE__ */ new Set();
    const result = [];
    const visit = (entity) => {
      const entityKey = key(entity) + (entity.entity ? `#${entity.entity}` : "");
      if (seen.has(entityKey)) return;
      seen.add(entityKey);
      const incoming = this.database.derivations.filter(
        (d) => (!this.runId || d.runId === this.runId) && key(d.target) === key(entity) && (!entity.entity || !d.target.entity || d.target.entity === entity.entity)
      );
      for (const edge of incoming) {
        result.push(edge);
        visit(edge.source);
      }
    };
    visit(target);
    return result;
  }
  compare(beforeRun, afterRun) {
    const before = this.database.runs.find((r) => r.id === beforeRun), after = this.database.runs.find((r) => r.id === afterRun);
    if (!before || !after) throw new Error("Both run IDs must exist");
    const oldMap = new Map(
      this.database.invocations.filter((i) => i.runId === beforeRun).map((i) => [i.taskId, i])
    );
    const newMap = new Map(
      this.database.invocations.filter((i) => i.runId === afterRun).map((i) => [i.taskId, i])
    );
    const tasks = [.../* @__PURE__ */ new Set([...oldMap.keys(), ...newMap.keys()])].sort().map((taskId) => {
      const a = oldMap.get(taskId), b = newMap.get(taskId);
      return {
        taskId,
        before: a?.output ?? null,
        after: b?.output ?? null,
        change: !a ? "added" : !b ? "removed" : a.output?.revision !== b.output?.revision ? "changed" : "unchanged",
        execution: b?.status ?? "absent",
        cache: b?.cache ?? null
      };
    });
    const inputKeys = [.../* @__PURE__ */ new Set([...Object.keys(before.inputs), ...Object.keys(after.inputs)])].sort();
    const inputs = inputKeys.filter(
      (k) => Object.hasOwn(before.inputs, k) !== Object.hasOwn(after.inputs, k) || canonical(before.inputs[k] ?? null) !== canonical(after.inputs[k] ?? null)
    ).map((k) => ({
      key: k,
      before: before.inputs[k] ?? null,
      after: after.inputs[k] ?? null,
      ...!Object.hasOwn(before.inputs, k) || !Object.hasOwn(after.inputs, k) ? { beforePresent: Object.hasOwn(before.inputs, k), afterPresent: Object.hasOwn(after.inputs, k) } : {}
    }));
    return { beforeRun, afterRun, inputs, tasks };
  }
  /** Minimal structural JSON diff with stable paths; array elements use numeric indices. */
  diff(before, after) {
    const a = this.artifact(before), b = this.artifact(after);
    if (!a || !b) throw new Error("Both artifacts must exist for a diff");
    const changes = [];
    const walk3 = (x, y, path, xPresent = true, yPresent = true) => {
      if (xPresent === yPresent && canonical(x ?? null) === canonical(y ?? null)) return;
      if (x && y && typeof x === "object" && typeof y === "object" && Array.isArray(x) === Array.isArray(y)) {
        const xx = x, yy = y;
        for (const name of /* @__PURE__ */ new Set([...Object.keys(xx), ...Object.keys(yy)]))
          walk3(
            xx[name],
            yy[name],
            `${path}/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`,
            Object.hasOwn(xx, name),
            Object.hasOwn(yy, name)
          );
      } else
        changes.push({
          path,
          before: x ?? null,
          after: y ?? null,
          ...!xPresent || !yPresent ? { beforePresent: xPresent, afterPresent: yPresent } : {}
        });
    };
    walk3(a.value, b.value, "");
    return changes;
  }
};

// ../wesen/cw-r5/src/framework/core/runtime.ts
var NONE = immutable([]);
var listOf = (items) => items.length ? immutable(items) : NONE;
var SIGNATURES = /* @__PURE__ */ new WeakMap();
var CompileError = class extends Error {
  constructor(message, invocationId, taskId, options) {
    super(message, options);
    this.invocationId = invocationId;
    this.taskId = taskId;
    this.name = "CompileError";
  }
};
function ref(artifact) {
  return { artifact: artifact.id, revision: artifact.revision };
}
function artifactKey(artifact) {
  return ("id" in artifact ? artifact.id : artifact.artifact) + "@" + artifact.revision;
}
var QueryRuntime = class {
  kinds = /* @__PURE__ */ new Map();
  passes = /* @__PURE__ */ new Map();
  passHistory = /* @__PURE__ */ new Map();
  policies = /* @__PURE__ */ new Map();
  policyHistory = /* @__PURE__ */ new Set();
  inputs = {};
  /** The canonical snapshot of `inputs` a run records, made once per change of the inputs (IRWB-069). */
  inputSnapshot;
  /** Entries by key, least recently used first (IRWB-069: `_touch` moves an entry to the end). */
  cache = /* @__PURE__ */ new Map();
  /** The cache's entries by logical task (IRWB-069: a lookup reads one task's entries, not the whole cache). */
  byTask = /* @__PURE__ */ new Map();
  lostEntries = /* @__PURE__ */ new Map();
  artifacts = /* @__PURE__ */ new Map();
  runRecords = [];
  invocationRecords = [];
  derivationRecords = [];
  runCounter = 0;
  /** The artifact objects in `artifacts` (IRWB-069: a cache hit publishes the artifact it published before). */
  known = /* @__PURE__ */ new WeakSet();
  /** How many cache entries hold each artifact, and the artifacts whose last entry was dropped (with `maxRuns`). */
  held = /* @__PURE__ */ new Map();
  released = /* @__PURE__ */ new Set();
  maxRuns;
  tick = 0;
  invocationCounter = 0;
  active = 0;
  maxCacheEntries;
  constructor(options = {}) {
    this.maxCacheEntries = options.maxCacheEntries ?? 2048;
    this.maxRuns = options.maxRuns ?? Infinity;
    assert(this.maxRuns >= 1, "The database keeps at least one run");
    assert(
      Number.isInteger(this.maxCacheEntries) && this.maxCacheEntries >= 0,
      "Cache capacity must be a nonnegative integer"
    );
  }
  registerKind(kind) {
    assert(this.active === 0, "Cannot change registry during a run");
    assert(kind.id.length && kind.version.length, "Kind id and schema version are required");
    assert(!this.kinds.has(kind.id), `IR kind ${kind.id} is already registered`);
    this.kinds.set(kind.id, Object.freeze({ ...kind }));
  }
  register(pass) {
    assert(
      !this.passes.has(pass.id),
      `Pass ${pass.id} is already registered; use replacePass with a new version`
    );
    this.install(pass);
  }
  replacePass(pass) {
    const old = this.passes.get(pass.id);
    assert(old, `Cannot replace unregistered pass ${pass.id}`);
    assert(old.version !== pass.version, "Replacing algorithm code requires a new pass version");
    this.install(pass);
  }
  install(pass) {
    assert(this.active === 0, "Cannot change registry during a run");
    assert(pass.id.length && pass.version.length, "Pass id and version are required");
    assert(this.kinds.has(pass.kind), `Unknown output IR kind ${pass.kind}`);
    assert(
      !this.passHistory.has(`${pass.id}@${pass.version}`),
      "A previously used pass version cannot be redefined"
    );
    this.passes.set(pass.id, Object.freeze({ ...pass }));
    this.passHistory.set(`${pass.id}@${pass.version}`, {
      id: pass.id,
      version: pass.version,
      kind: pass.kind,
      description: pass.description,
      role: pass.role ?? "transform",
      cache: pass.cache !== false
    });
  }
  /** Install or replace a semantic acceptance policy without redefining algorithm code.
   * Registry changes are forbidden during runs; each policy version has one meaning.
   */
  setPassPolicy(passId, policy) {
    assert(this.active === 0, "Cannot change pass policies during a run");
    assert(this.passes.has(passId), `Cannot attach a policy to unregistered pass ${passId}`);
    assert(
      typeof policy.id === "string" && policy.id.length > 0 && typeof policy.version === "string" && policy.version.length > 0,
      "Policy id and version are required"
    );
    assert(policy.cache === void 0 || typeof policy.cache === "boolean", "Policy cache must be boolean");
    for (const name of ["before", "reuse", "after", "committed", "failed"]) {
      assert(
        policy[name] === void 0 || typeof policy[name] === "function",
        `Policy ${name} must be a function`
      );
    }
    const key2 = canonical([passId, policy.id, policy.version]);
    assert(!this.policyHistory.has(key2), "A previously used policy version cannot be redefined");
    this.policies.set(passId, Object.freeze({ ...policy }));
    this.policyHistory.add(key2);
    return this;
  }
  removePassPolicy(passId) {
    assert(this.active === 0, "Cannot change pass policies during a run");
    return this.policies.delete(passId);
  }
  setInput(key2, value2) {
    return this.setInputs({ [key2]: value2 });
  }
  /** Set several inputs. An input set to the value it has (the same primitive or canonical object) is no change. */
  setInputs(inputs) {
    let next;
    for (const [key2, value2] of Object.entries(inputs)) {
      assert(key2.length > 0, "Input key must be nonempty");
      const captured2 = immutable(value2);
      if (Object.hasOwn(this.inputs, key2) && Object.is(this.inputs[key2], captured2)) continue;
      (next ??= { ...this.inputs })[key2] = captured2;
    }
    if (next) {
      this.inputs = next;
      this.inputSnapshot = void 0;
    }
    return this;
  }
  getInputs() {
    return immutable(this.inputs);
  }
  beginRun(label, options = {}) {
    const record2 = {
      id: `run-${++this.runCounter}`,
      label,
      startedAt: Date.now(),
      status: "running",
      inputs: this.inputSnapshot ??= immutable(this.inputs),
      roots: [],
      trace: options.trace ?? "full"
    };
    this.runRecords.push(record2);
    this.active++;
    return new CompilationRun(
      this,
      record2,
      new Map(this.passes),
      new Map(this.kinds),
      options.cache !== false,
      new Map(this.policies)
    );
  }
  async run(label, action, options = {}) {
    const run2 = this.beginRun(label, options);
    try {
      const value2 = await action(run2);
      await run2.finishAsync();
      return { value: value2, run: run2 };
    } catch (error) {
      run2.markFailed(error);
      await run2.finishAsync();
      throw error;
    }
  }
  /** IRWB-069: `run` for an action that answers without waiting (it uses `requireSync`). */
  runSync(label, action, options = {}) {
    const run2 = this.beginRun(label, options);
    let value2;
    try {
      value2 = action(run2);
    } catch (error) {
      run2.markFailed(error);
      run2.finish();
      throw error;
    }
    run2.finish();
    return { value: value2, run: run2 };
  }
  /** Explicit eviction is distinct from semantic invalidation and retained in explanations. */
  evict(taskId) {
    assert(this.active === 0, "Cannot evict while a run is active");
    let n = 0;
    for (const [key2, entry] of this.cache)
      if (!taskId || entry.task.id === taskId) {
        this.drop(entry);
        this.lostEntries.set(entry.task.id, "Entry was explicitly evicted");
        n++;
      }
    return n;
  }
  get query() {
    return new Queries(this.snapshot());
  }
  /** Current registration manifest without materializing retained execution history. */
  passDescriptors() {
    return immutable(
      [...this.passes.values()].map((pass) => ({
        id: pass.id,
        version: pass.version,
        kind: pass.kind,
        description: pass.description,
        role: pass.role ?? "transform",
        cache: pass.cache !== false
      }))
    );
  }
  /** Stored artifacts are already immutable. Exact revision lookup avoids a database-wide snapshot. */
  artifact(reference) {
    return this.artifacts.get(artifactKey(reference));
  }
  snapshot() {
    const structures = {};
    for (const [key2, artifact] of this.artifacts) {
      const kind = this.kinds.get(artifact.kind);
      if (kind.structure) structures[key2] = kind.structure(artifact.value);
    }
    return immutable({
      formatVersion: 1,
      runs: this.runRecords,
      passes: [...this.passHistory.values()],
      kinds: [...this.kinds.values()].map((k) => ({
        id: k.id,
        version: k.version,
        description: k.description
      })),
      artifacts: [...this.artifacts.values()],
      invocations: this.invocationRecords,
      derivations: this.derivationRecords,
      structures
    });
  }
  /** Internal runtime boundary: only CompilationRun calls these methods. */
  _finish() {
    this.active--;
    if (this.active === 0 && this.runRecords.length >= 2 * this.maxRuns) this.forget();
  }
  forget() {
    const first = this.runRecords.length - this.maxRuns;
    const kept = new Set(this.runRecords.slice(first).map((r) => r.id));
    this.runRecords = this.runRecords.slice(first);
    const candidates = new Set(this.released);
    this.released.clear();
    const invocations2 = [], live = /* @__PURE__ */ new Set();
    for (const i of this.invocationRecords) {
      const key2 = i.output && artifactKey(i.output);
      if (kept.has(i.runId)) {
        invocations2.push(i);
        if (key2) live.add(key2);
      } else if (key2) candidates.add(key2);
    }
    this.invocationRecords = invocations2;
    this.derivationRecords = this.derivationRecords.filter((d) => kept.has(d.runId));
    for (const key2 of candidates)
      if (!live.has(key2) && !this.held.get(key2)) {
        const artifact = this.artifacts.get(key2);
        if (artifact) this.known.delete(artifact);
        this.artifacts.delete(key2);
      }
  }
  _newInvocation() {
    return `inv-${++this.invocationCounter}`;
  }
  _record(record2) {
    this.invocationRecords.push(record2);
  }
  _artifact(artifact) {
    if (this.known.has(artifact)) return;
    this.known.add(artifact);
    this.artifacts.set(artifactKey(artifact), artifact);
  }
  _derive(record2) {
    this.derivationRecords.push(immutable(record2));
  }
  _candidates(taskId) {
    return [...this.byTask.get(taskId) ?? []].sort((a, b) => b.used - a.used);
  }
  _lost(taskId) {
    return this.lostEntries.get(taskId);
  }
  _touch(entry) {
    entry.used = ++this.tick;
    if (this.cache.get(entry.key) === entry) {
      this.cache.delete(entry.key);
      this.cache.set(entry.key, entry);
    }
  }
  drop(entry) {
    this.cache.delete(entry.key);
    const artifact = artifactKey(entry.artifact), holders = (this.held.get(artifact) ?? 1) - 1;
    if (holders) this.held.set(artifact, holders);
    else {
      this.held.delete(artifact);
      if (this.maxRuns !== Infinity) this.released.add(artifact);
    }
    const entries = this.byTask.get(entry.task.id);
    entries?.delete(entry);
    if (entries && !entries.size) this.byTask.delete(entry.task.id);
  }
  _store(entry) {
    if (this.maxCacheEntries === 0) {
      this.lostEntries.set(entry.task.id, "Cache capacity is zero");
      return;
    }
    const replaced = this.cache.get(entry.key);
    if (replaced) this.drop(replaced);
    entry.used = ++this.tick;
    this.cache.set(entry.key, entry);
    const artifact = artifactKey(entry.artifact);
    this.held.set(artifact, (this.held.get(artifact) ?? 0) + 1);
    let entries = this.byTask.get(entry.task.id);
    if (!entries) this.byTask.set(entry.task.id, entries = /* @__PURE__ */ new Set());
    entries.add(entry);
    this.lostEntries.delete(entry.task.id);
    while (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.values().next().value;
      this.drop(oldest);
      this.lostEntries.set(oldest.task.id, "Entry was evicted by the LRU capacity limit");
    }
  }
};
function beginInvocation(runtime, runId, task2, pass, policy, traversal) {
  const record2 = {
    id: runtime._newInvocation(),
    runId,
    taskId: task2.id,
    passId: task2.pass,
    passVersion: pass?.version ?? "unregistered",
    role: pass?.role ?? "transform",
    params: task2.params,
    status: "failed",
    startedAt: Date.now(),
    durationMs: 0,
    ...policy ? { policy: { id: policy.id, version: policy.version } } : {},
    dependencies: [],
    requests: [],
    cache: { status: "miss", reason: "No previous cache entry", changes: [], checkedEntries: 0 },
    decisions: [],
    metrics: [],
    diagnostics: [],
    checkpoints: []
  };
  const identity = Object.freeze({
    runId,
    invocationId: record2.id,
    task: task2,
    passVersion: record2.passVersion
  });
  const observations = {
    dependencies: [],
    decisions: [],
    diagnostics: [],
    metrics: [],
    checkpoints: [],
    derivations: []
  };
  const policyDerivations = [];
  const recordRequest = (child) => {
    if (!record2.requests.includes(child.id)) record2.requests.push(child.id);
  };
  const dependencyKey = (d) => d.type === "input" ? `i:${d.key}` : `t:${d.task.id}`;
  const recorded = /* @__PURE__ */ new Set(), recordedByPass = /* @__PURE__ */ new Set();
  const addDependency = (dependency, isPolicy = true) => {
    const key2 = dependencyKey(dependency);
    if (!recorded.has(key2)) {
      recorded.add(key2);
      record2.dependencies.push(dependency);
    }
    if (!isPolicy && !recordedByPass.has(key2)) {
      recordedByPass.add(key2);
      observations.dependencies.push(dependency);
    }
  };
  return {
    record: record2,
    identity,
    policy,
    policyState: void 0,
    traversal,
    cacheEligible: true,
    policyDerivations,
    observations,
    addDependency,
    recordRequest
  };
}
function assertNoError(record2) {
  assert(
    !record2.diagnostics.some((d) => d.severity === "error"),
    "Pass or policy reported an error diagnostic"
  );
}
function synchronous2(value2, label) {
  if (value2 && typeof value2.then === "function") {
    void Promise.resolve(value2).catch(() => {
    });
    throw new Error(`Policy ${label} must be synchronous`);
  }
}
function canonicalize(task2, pass, kind, result, record2) {
  const value2 = immutable(result);
  kind.validate(value2);
  assertNoError(record2);
  const contentHash = fingerprint(value2);
  return immutable({
    id: task2.id,
    kind: pass.kind,
    schemaVersion: kind.version,
    contentHash,
    // `fingerprint({ kind, schemaVersion, value })`, hashed from its pieces (data.ts)
    revision: revisionOf(pass.kind, kind.version, value2),
    value: value2
  });
}
var CompilationRun = class {
  constructor(compiler, state, passes, kinds, cacheEnabled, policies = /* @__PURE__ */ new Map()) {
    this.compiler = compiler;
    this.state = state;
    this.passes = passes;
    this.kinds = kinds;
    this.cacheEnabled = cacheEnabled;
    this.policies = policies;
  }
  completed = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  failures = /* @__PURE__ */ new Map();
  taskRequests = /* @__PURE__ */ new Map();
  waitEdges = /* @__PURE__ */ new Map();
  allInvocations = [];
  closed = false;
  closing = false;
  failed = false;
  get record() {
    return immutable(this.state);
  }
  get id() {
    return this.state.id;
  }
  get query() {
    return new Queries(this.compiler.snapshot(), this.id);
  }
  why(artifact) {
    return this.query.why(artifact);
  }
  dependencies(artifact) {
    return this.query.dependencies(artifact);
  }
  history(artifact) {
    return this.compiler.query.history(artifact);
  }
  explainCache(artifact) {
    return this.query.explainCache(artifact);
  }
  alternatives(artifact) {
    return this.query.alternatives(artifact);
  }
  compare(previous) {
    return this.compiler.query.compare(previous.id, this.id);
  }
  /** Inspect one invocation without copying every historical artifact and strategy trace. */
  invocation(taskId) {
    const record2 = this.allInvocations.findLast((i) => i.taskId === taskId);
    return record2 ? immutable(record2) : void 0;
  }
  /** Resolve an exact reference, or this run's successful logical task, without a full snapshot. */
  artifact(target) {
    if (typeof target !== "string") return this.compiler.artifact(target);
    return this.completed.get(target);
  }
  /** Attach immutable evidence owned by an execution layer, including failed execution traces.
   * Names are single-assignment so a finished plan cannot be silently rewritten in history.
   */
  recordExtension(namespace, value2) {
    assert(!this.closed && !this.closing, "Cannot attach evidence to a closed compilation run");
    assert(/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(namespace), "Extension namespace must be a nonempty identifier");
    assert(
      !Object.hasOwn(this.state.extensions ?? {}, namespace),
      `Run extension ${namespace} is already recorded`
    );
    const captured2 = immutable(value2);
    this.state.extensions = { ...this.state.extensions, [namespace]: captured2 };
  }
  async require(task2) {
    try {
      assert(!this.closing, "This compilation run is closing");
      const artifact = await this.resolve(task2);
      if (!this.state.roots.some((r) => artifactKey(r) === artifactKey(artifact)))
        this.state.roots.push(ref(artifact));
      return artifact;
    } catch (error) {
      this.failed = true;
      throw error;
    }
  }
  /**
   * IRWB-069: `require` for a caller that cannot wait (the analysis manager's synchronous path). The task and
   * everything it requires must answer with values.
   */
  requireSync(task2) {
    try {
      assert(!this.closing, "This compilation run is closing");
      const artifact = this.resolveSync(task2);
      if (!this.state.roots.some((r) => artifactKey(r) === artifactKey(artifact)))
        this.state.roots.push(ref(artifact));
      return artifact;
    } catch (error) {
      this.failed = true;
      throw error;
    }
  }
  /**
   * Run a single root as part of an enclosing Steps computation. The traversal belongs to its caller's
   * generator, including cancellation. Concurrent roots use require() on a shared run.
   */
  static *querySteps(runtime, label, root, options = {}) {
    const run2 = runtime.beginRun(label, options);
    let finished = false;
    try {
      const artifact = yield* run2.resolveSerialSteps(root(run2.id));
      run2.state.roots.push(ref(artifact));
      finished = true;
      return { value: artifact.value, run: run2 };
    } catch (error) {
      run2.markFailed(error);
      throw error;
    } finally {
      if (!finished) run2.failed = true;
      if (run2.pending.size) yield* wait(run2.finishAsync());
      else run2.finish();
    }
  }
  finish() {
    if (this.closed) return;
    assert(this.pending.size === 0, "Await all task requests before finishing the run");
    this.state.endedAt = Date.now();
    this.state.status = this.failed ? "failed" : "succeeded";
    this.closed = true;
    this.compiler._finish();
  }
  /** Drain independently scheduled roots after a rejection before releasing the run's registry snapshot. */
  async finishAsync() {
    this.closing = true;
    while (this.pending.size) await Promise.allSettled([...this.pending.values()]);
    this.finish();
  }
  markFailed(error) {
    this.failed = true;
    this.state.error = error instanceof Error ? error.message : String(error);
  }
  reaches(from, to, seen = /* @__PURE__ */ new Set()) {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return [...this.waitEdges.get(from) ?? []].some((next) => this.reaches(next, to, seen));
  }
  /** Admit a request: one definition per logical task in a run, no dependency cycle, and the wait edge. */
  admit(request, parent) {
    assert(!this.closed, "This compilation run has finished");
    const task2 = immutable(request);
    assert(typeof task2.id === "string" && task2.id.length > 0, "Task logical id is required");
    let signature = SIGNATURES.get(task2);
    if (signature === void 0)
      SIGNATURES.set(task2, signature = canonical({ pass: task2.pass, params: task2.params }));
    const existing = this.taskRequests.get(task2.id);
    assert(
      !existing || existing === signature,
      `Conflicting definitions for logical task ${task2.id} in one run`
    );
    this.taskRequests.set(task2.id, signature);
    if (parent) {
      assert(!this.reaches(task2.id, parent), `Dependency cycle: ${parent} -> ${task2.id}`);
      const edges = this.waitEdges.get(parent) ?? /* @__PURE__ */ new Set();
      edges.add(task2.id);
      this.waitEdges.set(parent, edges);
    }
    return task2;
  }
  async resolve(request, parent) {
    const task2 = this.admit(request, parent);
    try {
      const completed = this.completed.get(task2.id);
      if (completed) return completed;
      if (this.failures.has(task2.id)) throw this.failures.get(task2.id);
      const waiting = this.pending.get(task2.id);
      if (waiting) return await waiting;
      const execution = Promise.resolve().then(() => this.execute(task2));
      this.pending.set(task2.id, execution);
      try {
        const result = await execution;
        this.completed.set(task2.id, result);
        return result;
      } catch (error) {
        this.failures.set(task2.id, error);
        throw error;
      } finally {
        this.pending.delete(task2.id);
      }
    } finally {
      if (parent) this.waitEdges.get(parent)?.delete(task2.id);
    }
  }
  /**
   * IRWB-069: `resolve` for a caller that cannot wait (steps.ts). The task, its policy hooks and everything it
   * requires must answer with values; the first promise is refused by `driveSync` and the task fails.
   */
  resolveSync(request, parent) {
    return driveSync(this.resolveSerialSteps(request, parent, true), `Task ${request.id}`);
  }
  /** Sequential traversal. Delegation lets the owner close every active query at its first asynchronous step. */
  *resolveSerialSteps(request, parent, synchronous3 = false) {
    if (!synchronous3 && this.pending.size) return yield* wait(this.resolve(request, parent));
    const task2 = this.admit(request, parent);
    try {
      const completed = this.completed.get(task2.id);
      if (completed) return completed;
      if (this.failures.has(task2.id)) throw this.failures.get(task2.id);
      assert(!this.pending.has(task2.id), `Task ${task2.id} is being computed asynchronously; await it`);
      try {
        const result = synchronous3 ? driveSync(this.executeSteps(task2, "sync"), `Task ${task2.id}`) : yield* this.executeSteps(task2, "enclosing");
        this.completed.set(task2.id, result);
        return result;
      } catch (error) {
        this.failures.set(task2.id, error);
        throw error;
      }
    } finally {
      if (parent) this.waitEdges.get(parent)?.delete(task2.id);
    }
  }
  execute(task2) {
    return driveAsync(this.executeSteps(task2, "async"));
  }
  /**
   * A query evaluation shared by both drivers. resolveChild supplies the caller's dependency traversal.
   */
  *executeSteps(task2, traversal) {
    const start = performance.now();
    const pass = this.passes.get(task2.pass);
    const policy = this.policies.get(task2.pass);
    const frame = beginInvocation(this.compiler, this.id, task2, pass, policy, traversal);
    const { record: record2, identity } = frame;
    this.allInvocations.push(record2);
    this.compiler._record(record2);
    try {
      assert(pass, `Pass ${task2.pass} is not registered`);
      const kind = this.kinds.get(pass.kind);
      if (policy?.before)
        frame.policyState = yield* this.withContext(
          frame,
          true,
          (ctx) => wait(policy.before(ctx, task2.params))
        );
      assertNoError(record2);
      const replay = yield* this.checkReplay(frame, pass, kind);
      if (replay) return replay;
      const result = yield* this.withContext(
        frame,
        false,
        (ctx) => pass.steps ? pass.steps(ctx, task2.params) : wait(pass.run(ctx, task2.params))
      );
      const artifact = canonicalize(task2, pass, kind, result, record2);
      yield* this.accept(frame, artifact, false);
      this.storeResult(frame, pass, kind, artifact);
      return artifact;
    } catch (error) {
      this.failed = true;
      record2.status = "failed";
      record2.error = error instanceof Error ? error.message : String(error);
      record2.diagnostics.push({ severity: "error", code: "PASS_FAILED", message: record2.error });
      if (policy?.failed)
        try {
          yield policy.failed(identity, task2.params, frame.policyState, error);
        } catch (failureError) {
          record2.diagnostics.push({
            severity: "warning",
            code: "POLICY_FAILURE_HANDLER_FAILED",
            message: failureError instanceof Error ? failureError.message : String(failureError)
          });
        }
      throw new CompileError(`${task2.id}: ${record2.error}`, record2.id, task2.id, { cause: error });
    } finally {
      record2.durationMs = performance.now() - start;
    }
  }
  *resolveChild(task2, parent, traversal) {
    if (traversal === "sync") return this.resolveSync(task2, parent);
    if (traversal === "async") return yield* wait(this.resolve(task2, parent));
    return yield* this.resolveSerialSteps(task2, parent);
  }
  dependencyContext(frame, isPolicy, checkContext, outstanding) {
    const {
      identity: { task: task2 },
      recordRequest,
      addDependency
    } = frame;
    const capture = (child) => {
      checkContext();
      const captured2 = immutable(child);
      recordRequest(captured2);
      return captured2;
    };
    const observe = (child, artifact) => {
      checkContext();
      addDependency(
        { type: "task", task: child, artifact: ref(artifact), fingerprint: artifact.revision },
        isPolicy
      );
      return artifact;
    };
    const failed = (error) => {
      frame.cacheEligible = false;
      throw error;
    };
    const run2 = this;
    const dependencies2 = {
      read: (key2) => {
        checkContext();
        if (!Object.hasOwn(this.state.inputs, key2)) {
          frame.cacheEligible = false;
          throw new Error(`Input ${key2} is not defined`);
        }
        const value2 = this.state.inputs[key2];
        addDependency({ type: "input", key: key2, value: value2, fingerprint: fingerprint(value2) }, isPolicy);
        return value2;
      },
      require: (child) => {
        const captured2 = capture(child);
        const request = this.resolve(captured2, task2.id).then((artifact) => observe(captured2, artifact), failed);
        outstanding.add(request);
        void request.then(
          () => outstanding.delete(request),
          () => outstanding.delete(request)
        );
        return request;
      },
      requireNow: (child) => {
        const captured2 = capture(child);
        try {
          return observe(captured2, this.resolveSync(captured2, task2.id));
        } catch (error) {
          return failed(error);
        }
      },
      *requireSteps(child) {
        if (frame.traversal === "async") return yield* wait(dependencies2.require(child));
        if (frame.traversal === "sync") return dependencies2.requireNow(child);
        const captured2 = capture(child);
        try {
          return observe(captured2, yield* run2.resolveSerialSteps(captured2, task2.id));
        } catch (error) {
          return failed(error);
        }
      }
    };
    return dependencies2;
  }
  // Each hook gets a separate lifetime. A retained context cannot mutate a later hook.
  *withContext(frame, isPolicy, action) {
    const { identity, record: record2, observations, policyDerivations } = frame;
    let open = true;
    const outstanding = /* @__PURE__ */ new Set();
    const checkContext = () => assert(
      open,
      `${isPolicy ? "Policy" : "Pass"} context cannot be used after the ${isPolicy ? "hook" : "pass"} returns`
    );
    const ctx = {
      ...identity,
      ...this.dependencyContext(frame, isPolicy, checkContext, outstanding),
      decision: (d) => {
        checkContext();
        const value2 = immutable(d);
        record2.decisions.push(value2);
        if (!isPolicy) observations.decisions.push(value2);
      },
      diagnostic: (d) => {
        checkContext();
        const value2 = immutable(d);
        record2.diagnostics.push(value2);
        if (!isPolicy) observations.diagnostics.push(value2);
      },
      metric: (name, value2, unit) => {
        checkContext();
        assert(Number.isFinite(value2), `Metric ${name} is nonfinite`);
        const item = unit ? { name, value: value2, unit } : { name, value: value2 };
        record2.metrics.push(item);
        if (!isPolicy) observations.metrics.push(item);
      },
      checkpoint: (label, data) => {
        checkContext();
        if (this.state.trace === "full") {
          const value2 = immutable({ label, data });
          record2.checkpoints.push(value2);
          if (!isPolicy) observations.checkpoints.push(value2);
        }
      },
      derive: (source, mapping = {}) => {
        checkContext();
        assert(
          record2.dependencies.some((d) => d.type === "task" && artifactKey(d.artifact) === artifactKey(source)),
          "Provenance must refer to an artifact required by this pass"
        );
        (isPolicy ? policyDerivations : observations.derivations).push(
          immutable({
            source: ref(source),
            from: mapping.from ?? [],
            to: mapping.to ?? [],
            relation: mapping.relation ?? "derived-from"
          })
        );
      }
    };
    try {
      const value2 = yield* action(ctx);
      if (outstanding.size) {
        yield Promise.allSettled([...outstanding]);
        throw new Error(
          `${isPolicy ? "Policy hook" : "Pass"} returned before its required tasks completed; await every ctx.require call`
        );
      }
      return value2;
    } finally {
      try {
        if (outstanding.size) yield Promise.allSettled([...outstanding]);
      } finally {
        open = false;
      }
    }
  }
  *accept(frame, artifact, cached) {
    const { identity, policy, policyState, record: record2 } = frame;
    const { task: task2 } = identity;
    if (policy?.after)
      yield* this.withContext(
        frame,
        true,
        (ctx) => wait(policy.after(ctx, task2.params, artifact, policyState, { cached }))
      );
    assertNoError(record2);
    if (policy?.committed)
      synchronous2(
        policy.committed(identity, task2.params, artifact, policyState, { cached }),
        "committed hook"
      );
  }
  *checkReplay(frame, pass, kind) {
    const {
      policy,
      record: record2,
      policyState,
      identity: { task: task2 }
    } = frame;
    if (this.cacheEnabled && pass.cache !== false && policy?.cache !== false) {
      const candidates = this.compiler._candidates(task2.id);
      let firstChanges = [];
      for (const candidate of candidates) {
        record2.cache.checkedEntries++;
        const changes = yield* this.replayChanges(frame, pass, kind, candidate);
        if (changes.length === 0 && policy?.reuse) {
          const reuse = yield* this.withContext(
            frame,
            true,
            (ctx) => wait(
              policy.reuse(ctx, task2.params, candidate.artifact, policyState, {
                originInvocation: candidate.originInvocation,
                key: candidate.key
              })
            )
          );
          assert(
            reuse && typeof reuse.allow === "boolean" && typeof reuse.reason === "string",
            "Policy reuse must return an allow decision and a reason"
          );
          if (!reuse.allow)
            changes.push({
              dependency: "policy",
              reason: reuse.reason,
              before: candidate.originInvocation
            });
        }
        if (changes.length === 0) return yield* this.publishReplay(frame, candidate);
        if (firstChanges.length === 0) firstChanges = changes;
      }
      record2.cache.changes = firstChanges;
      record2.cache.reason = firstChanges.length ? firstChanges.map((c) => `${c.dependency}: ${c.reason}`).join("; ") : this.compiler._lost(task2.id) ?? "No previous cache entry";
    } else
      record2.cache = {
        status: "disabled",
        reason: pass.cache === false ? "Pass declared noncacheable" : policy?.cache === false ? "Acceptance policy requires algorithm execution" : "Caching disabled for this run",
        changes: [],
        checkedEntries: 0
      };
  }
  *replayChanges(frame, pass, kind, candidate) {
    const {
      identity: { task: task2 },
      recordRequest
    } = frame;
    const changes = [];
    if (candidate.task.pass !== task2.pass)
      changes.push({
        dependency: "pass",
        reason: "Pass identity changed",
        before: candidate.task.pass,
        after: task2.pass
      });
    if (candidate.passVersion !== pass.version)
      changes.push({
        dependency: "version",
        reason: "Algorithm version changed",
        before: candidate.passVersion,
        after: pass.version
      });
    if (candidate.kind !== pass.kind || candidate.schemaVersion !== kind.version)
      changes.push({
        dependency: "schema",
        reason: "Output IR schema changed",
        before: `${candidate.kind}@${candidate.schemaVersion}`,
        after: `${pass.kind}@${kind.version}`
      });
    if (candidate.task.params !== task2.params && canonical(candidate.task.params) !== canonical(task2.params))
      changes.push({
        dependency: "params",
        reason: "Explicit task parameters changed",
        before: candidate.task.params,
        after: task2.params
      });
    if (this.state.trace === "full" && candidate.trace !== "full")
      changes.push({
        dependency: "trace",
        reason: "Full trace was not retained by the cached invocation"
      });
    if (changes.length === 0) {
      for (const dependency of candidate.dependencies.filter((d) => d.type === "input")) {
        const exists = Object.hasOwn(this.state.inputs, dependency.key);
        const current = exists ? this.state.inputs[dependency.key] : null;
        if (!exists || !Object.is(current, dependency.value) && fingerprint(current) !== dependency.fingerprint)
          changes.push({
            dependency: dependency.key,
            reason: exists ? "Read input changed" : "Read input was removed",
            before: dependency.value,
            after: current
          });
      }
      if (changes.length === 0) {
        for (const dependency of candidate.dependencies.filter((d) => d.type === "task")) {
          recordRequest(dependency.task);
          let current;
          try {
            current = yield* this.resolveChild(dependency.task, task2.id, frame.traversal);
          } catch (error) {
            changes.push({
              dependency: dependency.task.id,
              reason: "Previously required task no longer succeeds",
              before: dependency.artifact,
              after: error instanceof Error ? error.message : String(error)
            });
            break;
          }
          if (current.revision !== dependency.fingerprint) {
            changes.push({
              dependency: dependency.task.id,
              reason: "Required artifact revision changed",
              before: dependency.artifact,
              after: ref(current)
            });
            break;
          }
        }
      }
    }
    return changes;
  }
  *publishReplay(frame, candidate) {
    const { record: record2, addDependency, policyDerivations } = frame;
    for (const dependency of candidate.dependencies) addDependency(dependency);
    record2.decisions.push(...candidate.decisions);
    record2.diagnostics.push(...candidate.diagnostics);
    record2.metrics.push(...candidate.metrics);
    if (this.state.trace === "full") record2.checkpoints.push(...candidate.checkpoints);
    record2.cache = {
      status: "hit",
      reason: "Algorithm, parameters, schema, and every recorded dependency match; current acceptance policy is checked separately",
      changes: [],
      key: candidate.key,
      originInvocation: candidate.originInvocation,
      checkedEntries: record2.cache.checkedEntries
    };
    yield* this.accept(frame, candidate.artifact, true);
    this.compiler._touch(candidate);
    record2.status = "cached";
    record2.output = ref(candidate.artifact);
    this.compiler._artifact(candidate.artifact);
    this.recordDerivations([...candidate.derivations, ...policyDerivations], candidate.artifact, record2);
    return candidate.artifact;
  }
  storeResult(frame, pass, kind, artifact) {
    const {
      record: record2,
      identity: { task: task2 },
      policy,
      cacheEligible,
      observations,
      policyDerivations
    } = frame;
    record2.status = "executed";
    record2.output = ref(artifact);
    this.compiler._artifact(artifact);
    this.recordDerivations([...observations.derivations, ...policyDerivations], artifact, record2);
    if (!cacheEligible)
      record2.cache = {
        status: "disabled",
        reason: "A missing input or failed requirement was caught by this pass; fallback results are not cacheable",
        changes: record2.cache.changes,
        checkedEntries: record2.cache.checkedEntries
      };
    if (this.cacheEnabled && pass.cache !== false && policy?.cache !== false && cacheEligible) {
      const key2 = fingerprint({
        task: task2,
        passVersion: pass.version,
        schemaVersion: kind.version,
        dependencies: observations.dependencies
      });
      record2.cache.key = key2;
      this.compiler._store({
        key: key2,
        task: task2,
        passVersion: pass.version,
        schemaVersion: kind.version,
        kind: pass.kind,
        artifact,
        dependencies: immutable(observations.dependencies),
        decisions: listOf(observations.decisions),
        diagnostics: listOf(observations.diagnostics),
        metrics: listOf(observations.metrics),
        checkpoints: listOf(observations.checkpoints),
        derivations: listOf(observations.derivations),
        originInvocation: record2.id,
        trace: this.state.trace,
        used: 0
      });
    }
  }
  recordDerivations(mappings, output, invocation) {
    for (const mapping of mappings) {
      const from = mapping.from.length ? mapping.from : [void 0];
      const to = mapping.to.length ? mapping.to : [void 0];
      const pairs = from.length === to.length ? from.map((f, i) => [f, to[i]]) : from.flatMap((f) => to.map((t) => [f, t]));
      for (const [sourceEntity, targetEntity] of pairs) {
        this.compiler._derive({
          source: { ...mapping.source, ...sourceEntity === void 0 ? {} : { entity: sourceEntity } },
          target: { ...ref(output), ...targetEntity === void 0 ? {} : { entity: targetEntity } },
          relation: mapping.relation,
          invocationId: invocation.id,
          runId: this.id
        });
      }
    }
  }
};

// ../wesen/cw-r5/src/framework/contracts/definitions.ts
var nonempty2 = (value2) => typeof value2 === "string" && value2.trim().length > 0;
function portType(value2, category) {
  if (!value2 || typeof value2 !== "object" || !["ir", "type"].includes(
    value2.category
  ) || category && value2.category !== category || typeof value2.validate !== "function")
    throw new Error(`Expected ${category ?? "IR or scalar"} type with runtime validator`);
}
function ports(value2) {
  if (!value2 || typeof value2 !== "object" || Array.isArray(value2))
    throw new Error("Expected named port definitions");
  for (const [name, type] of Object.entries(value2)) {
    if (!nonempty2(name)) throw new Error("Port name required");
    portType(type);
  }
}
function base(value2) {
  if (!nonempty2(value2.id) || !nonempty2(value2.version) || typeof value2.description !== "string")
    throw new Error("Definitions need id, version and description");
  return deepFreeze(value2);
}
var defineType = (d) => {
  if (typeof d.validate !== "function") throw new Error("Type requires a runtime validator");
  return base({
    ...d,
    category: "type"
  });
};
var defineIR = (d) => {
  if (typeof d.validate !== "function") throw new Error("IR requires a runtime validator");
  return base({
    ...d,
    category: "ir"
  });
};
var defineAnalysis = (d) => {
  portType(d.input, "ir");
  portType(d.output, "type");
  if (typeof d.run !== "function") throw new Error("Analysis needs run");
  if (d.transfer && (!nonempty2(d.transfer.id) || !nonempty2(d.transfer.version) || typeof d.transfer.verify !== "function"))
    throw new Error("Analysis transfer needs exact rule identity and verifier");
  return base({
    ...d,
    category: "analysis"
  });
};
var defineProperty = (d) => {
  portType(d.subject, "ir");
  if (!d.check || d.check.category !== "analysis") throw new Error("Property needs an analysis checker");
  if (d.proofVerifier && (d.proofVerifier.input.id !== d.subject.id || d.proofVerifier.input.version !== d.subject.version))
    throw new Error("Proof verifier input must match property subject IR");
  if (d.subject.id !== d.check.input.id || d.subject.version !== d.check.input.version)
    throw new Error("Property checker input must match its subject IR");
  return base({
    ...d,
    category: "property"
  });
};
var defineInvariant = (d) => {
  ports(d.inputs);
  if (typeof d.check !== "function") throw new Error("Invariant needs a checker");
  return base({
    ...d,
    category: "invariant"
  });
};
function defineTransformation(d) {
  ports(d.inputs);
  ports(d.outputs);
  const result = base({
    ...d,
    category: "transformation",
    requires: d.requires ?? [],
    preserves: d.preserves ?? [],
    ensures: d.ensures ?? [],
    establishes: d.establishes ?? [],
    cache: d.cache ?? "pure",
    correspondence: d.correspondence ?? []
  });
  if (!["pure", "tracked", "never"].includes(result.cache)) throw new Error("Invalid cache policy");
  const selector = (s, pre = false) => {
    if (!s || !["inputs", "outputs"].includes(s.from) || !nonempty2(s.port))
      throw new Error("Invalid contract port selector");
    if (pre && s.from === "outputs") throw new Error("Preconditions cannot refer to outputs");
    const ports2 = s.from === "inputs" ? result.inputs : result.outputs;
    if (!Object.hasOwn(ports2, s.port)) throw new Error(`Unknown ${s.from} port ${s.port}`);
    return ports2[s.port];
  };
  for (const [phase, conditions] of [
    ["requires", result.requires],
    ["ensures", result.ensures],
    ["establishes", result.establishes]
  ])
    for (const c of conditions) {
      if ("property" in c) {
        const type = selector(c.subject, phase === "requires");
        if (type.category !== "ir" || type.id !== c.property.subject.id || type.version !== c.property.subject.version)
          throw new Error(`Property ${c.property.id} is incompatible with port ${c.subject.port}`);
      } else {
        for (const [name, type] of Object.entries(c.invariant.inputs)) {
          const s = c.bindings[name];
          if (!s) throw new Error(`Missing invariant binding ${name}`);
          const bound = selector(s, phase === "requires");
          if (bound.category !== type.category || bound.id !== type.id || bound.version !== type.version)
            throw new Error(`Invariant port ${name} is incompatible`);
        }
        if (Object.keys(c.bindings).length !== Object.keys(c.invariant.inputs).length)
          throw new Error("Unexpected invariant bindings");
      }
    }
  for (const p of result.preserves) {
    const from = result.inputs[p.from], to = result.outputs[p.to];
    if (!from || !to || from.category !== "ir" || to.category !== "ir" || from.id !== p.property.subject.id || to.id !== p.property.subject.id || from.version !== p.property.subject.version || to.version !== p.property.subject.version)
      throw new Error(`Preservation ${p.property.id} needs compatible IR input/output ports`);
    if (!["check", "transfer"].includes(p.mode)) throw new Error("Preservation mode must be check/transfer");
    if (p.mode === "transfer" && (!p.correspondence || !p.property.check.transfer))
      throw new Error("Transfer preservation needs a correspondence and registered transfer checker");
  }
  for (const c of result.correspondence) {
    if (c.coverage !== void 0 && !["partial", "nonempty", "source", "target", "both"].includes(c.coverage))
      throw new Error("Invalid correspondence coverage");
    if (result.inputs[c.from]?.category !== "ir" || result.outputs[c.to]?.category !== "ir")
      throw new Error("Correspondence requirements need IR input/output ports");
  }
  return result;
}
var definitionRef = (d) => ({
  id: d.id,
  version: d.version
});
function shape(v) {
  if (typeof v === "function") return "[implementation]";
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === "object") {
    if ("category" in v && "id" in v && "version" in v) return definitionRef(v);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  }
  return v;
}
function describeDefinition(d) {
  const { id, version, description, category, ...other } = d;
  return immutable({
    id,
    version,
    description,
    category,
    schema: shape(other)
  });
}
function createArtifact(ir, id, value2) {
  if (!nonempty2(id)) throw new Error("Artifact id required");
  const captured2 = immutable(value2);
  ir.validate(captured2);
  return immutable({
    id,
    kind: ir.id,
    schemaVersion: ir.version,
    contentHash: fingerprint(captured2),
    revision: fingerprint({
      kind: ir.id,
      schemaVersion: ir.version,
      value: captured2
    }),
    value: captured2
  });
}
function validateArtifact(ir, value2) {
  if (!value2 || typeof value2 !== "object") throw new Error(`Expected ${ir.id} artifact`);
  const a = value2;
  if (a.kind !== ir.id || a.schemaVersion !== ir.version || !nonempty2(a.id))
    throw new Error(`Expected ${ir.id}@${ir.version} artifact`);
  validateOnce(ir.validate, a.value, void 0, ir);
  if (a.contentHash !== fingerprint(a.value) || a.revision !== revisionOf(a.kind, a.schemaVersion, a.value))
    throw new Error("Artifact content/revision hash does not match its immutable value");
  if (!isCanonical(a)) canonical(a);
}
var CheckResultType = defineType({
  id: "contract.check-result",
  version: "1",
  description: "Dynamically checked proposition and its evidence",
  validate(v) {
    if (!v || typeof v !== "object" || typeof v.ok !== "boolean")
      throw new Error("Expected {ok:boolean, reason?, evidence?}");
    if (v.reason !== void 0 && typeof v.reason !== "string")
      throw new Error("Check reason must be text");
  }
});
var FiniteNumber = defineType({
  id: "contract.finite-number",
  version: "1",
  description: "Finite scalar number",
  validate(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Expected finite number");
  }
});
var Integer = defineType({
  id: "contract.integer",
  version: "1",
  description: "Safe integer",
  validate(v) {
    if (!Number.isSafeInteger(v)) throw new Error("Expected safe integer");
  }
});
var JsonValue = defineType({
  id: "contract.json",
  version: "1",
  description: "Finite acyclic JSON value",
  validate(v) {
    canonical(v);
  }
});

// ../wesen/cw-r5/src/framework/contracts/registry.ts
var ContractRegistry = class {
  definitions = /* @__PURE__ */ new Map();
  register(definition) {
    const key2 = this.key(definition), existing = this.definitions.get(key2);
    if (existing) {
      if (existing === definition) return definition;
      if (canonical(describeDefinition(existing)) !== canonical(describeDefinition(definition)))
        throw new Error(`Definition ${definition.id}@${definition.version} cannot be redefined`);
      for (const dependency of this.dependencies(definition)) this.register(dependency);
      return existing;
    }
    this.definitions.set(key2, definition);
    try {
      for (const dependency of this.dependencies(definition)) this.register(dependency);
    } catch (error) {
      this.definitions.delete(key2);
      throw error;
    }
    return definition;
  }
  get(ref5, category) {
    const d = this.definitions.get(this.key(ref5));
    if (!d) throw new Error(`Definition ${ref5.id}@${ref5.version} is not registered`);
    if (category && d.category !== category)
      throw new Error(`Expected ${category}, got ${d.category} for ${ref5.id}`);
    return d;
  }
  has(ref5, category) {
    try {
      this.get(ref5, category);
      return true;
    } catch {
      return false;
    }
  }
  list() {
    return [...this.definitions.values()].map(describeDefinition).sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  }
  key(ref5) {
    return JSON.stringify([ref5.id, ref5.version]);
  }
  dependencies(d) {
    switch (d.category) {
      case "type":
      case "ir":
        return [];
      case "analysis":
        return [d.input, d.output];
      case "property":
        return [d.subject, d.check, ...d.proofVerifier ? [d.proofVerifier] : []];
      case "invariant":
        return Object.values(d.inputs);
      case "transformation":
        return [
          ...Object.values(d.inputs),
          ...Object.values(d.outputs),
          ...[...d.requires, ...d.ensures, ...d.establishes].map(
            (c) => "property" in c ? c.property : c.invariant
          ),
          ...d.preserves.map((p) => p.property)
        ];
    }
  }
};

// ../wesen/cw-r5/src/framework/contracts/analysis-manager.ts
var ContractError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "ContractError";
  }
};
function separable(definition, separation) {
  if (!nonemptyText(separation.partition?.id) || !nonemptyText(separation.partition?.version))
    throw new Error(`Analysis ${definition.id}: a partition needs an id and a version`);
  if (typeof separation.partition.parts !== "function" || typeof separation.part !== "function" || typeof separation.combine !== "function")
    throw new Error(`Analysis ${definition.id}: a separation needs parts, part and combine`);
  return Object.assign(Object.create(Object.getPrototypeOf(definition)), definition, {
    separable: Object.freeze({ ...separation })
  });
}
var nonemptyText = (x) => typeof x === "string" && x.trim().length > 0;
var separationOf = (d) => d.separable;
var QUERY_CACHE = 16384;
var QUERY_RUNS = 64;
var PARTITION_REFS = /* @__PURE__ */ new WeakMap();
var partitionRef = (partition) => {
  let ref5 = PARTITION_REFS.get(partition);
  if (!ref5)
    PARTITION_REFS.set(partition, ref5 = immutable({ id: partition.id, version: partition.version }));
  return ref5;
};
var PART_QUERY = "contracts.analysis.part";
var WHOLE_QUERY = "contracts.analysis.whole";
var QUERY_VALUE = "contracts.analysis.value";
var ref2 = (a) => ({
  artifact: a.id,
  revision: a.revision
});
var sameRef = (a, b) => a.artifact === b.id && a.revision === b.revision;
var subjectKey = (a) => canonical({
  id: a.id,
  revision: a.revision,
  kind: a.kind,
  schemaVersion: a.schemaVersion
});
var uniquePush = (items, dependency) => {
  if (!items.some((d) => canonical(d) === canonical(dependency))) items.push(immutable(dependency));
};
function assuranceOf(evidence) {
  const method = evidence?.method;
  if (method === "sampled") return "checked-sampled";
  if (method === "exhaustive" || method === "exact") return "checked-exact";
  return "checked";
}
var checkResult = (v) => {
  CheckResultType.validate(v);
  return immutable(v);
};
var AnalysisManager = class {
  registry;
  store = {
    analyses: /* @__PURE__ */ new Map(),
    facts: /* @__PURE__ */ new Map(),
    analysisHistory: /* @__PURE__ */ new Map(),
    factHistory: /* @__PURE__ */ new Map()
  };
  executions = [];
  events = [];
  epochs = /* @__PURE__ */ new Map();
  runtime;
  /** The parts of the request being answered, by input key, and what its queries ran. */
  partsByRun = /* @__PURE__ */ new Map();
  partQueries = /* @__PURE__ */ new Map();
  serial = 0;
  constructor(registry = new ContractRegistry()) {
    this.registry = registry;
  }
  /**
   * IRWB-069: the query runtime that answers separable analyses; its records say what was reused and why. Made at
   * its first use, so a manager that is asked no separable analysis does not pay for one.
   */
  get queries() {
    return this.runtime ??= this.makeQueries();
  }
  makeQueries() {
    const queries = new QueryRuntime({ maxCacheEntries: QUERY_CACHE, maxRuns: QUERY_RUNS });
    queries.registerKind({
      id: QUERY_VALUE,
      version: "1",
      description: "The value of an analysis on a part, or combined over the parts",
      validate: () => {
      }
    });
    const manager = this;
    queries.register({
      id: PART_QUERY,
      version: "1",
      kind: QUERY_VALUE,
      role: "analysis",
      description: "A separable analysis on one part of its subject, keyed by the part's fingerprint",
      steps: function* (ctx, q) {
        const definition = manager.registry.get(q.analysis, "analysis");
        ctx.read(q.input);
        const now = manager.partsByRun.get(ctx.runId);
        const result = separationOf(definition).part(now.byInput.get(q.input).content, q.params);
        let settled = false;
        try {
          const value2 = yield* wait(result);
          settled = true;
          now.computed.push(q.part);
          return value2;
        } catch (error) {
          settled = true;
          throw error;
        } finally {
          if (!settled)
            throw new ContractError(
              "separable-async",
              `Analysis ${definition.id} is separable: its part analysis must answer synchronously`
            );
        }
      }
    });
    queries.register({
      id: WHOLE_QUERY,
      version: "1",
      kind: QUERY_VALUE,
      role: "analysis",
      description: "A separable analysis combined over the parts of its subject",
      steps: function* (ctx, q) {
        const definition = manager.registry.get(q.analysis, "analysis");
        const results = [];
        for (const child of q.parts)
          results.push([child.params.part, (yield* ctx.requireSteps(child)).value]);
        manager.partsByRun.get(ctx.runId).combined = true;
        return separationOf(definition).combine(results);
      }
    });
    return queries;
  }
  /**
   * IRWB-069: a separable analysis of `subject`, through the runtime's queries. The inputs are the parts'
   * fingerprints, named by partition, artifact and part, so the same queries serve every revision of an artifact.
   */
  *answerByParts(definition, separation, subject, params) {
    const analysis = definitionRef(definition), partition = partitionRef(separation.partition), scope = `${partition.id}@${partition.version}/${subject.kind}@${subject.schemaVersion}/${subject.id}`, name = `${analysis.id}@${analysis.version}${params === null ? "" : `?${fingerprint(params)}`}`, wholeId = `${name}/${scope}`;
    let known = this.partQueries.get(wholeId);
    if (!known) this.partQueries.set(wholeId, known = { parts: /* @__PURE__ */ new Map() });
    const now = {
      byInput: /* @__PURE__ */ new Map(),
      computed: [],
      combined: false
    }, inputs = {}, tasks = [];
    for (const part of separation.partition.parts(subject)) {
      let query = known.parts.get(part.name);
      if (!query) {
        const input2 = `part:${scope}/${part.name}`;
        query = immutable(
          task(`${wholeId}/${part.name}`, PART_QUERY, { analysis, part: part.name, input: input2, params })
        );
        known.parts.set(part.name, query);
      }
      const input = query.params.input;
      if (now.byInput.has(input))
        throw new ContractError("partition", `Partition ${partition.id} names part ${part.name} twice`);
      now.byInput.set(input, part);
      inputs[input] = part.fingerprint;
      tasks.push(query);
    }
    let whole = known.whole;
    if (!whole || whole.params.parts.length !== tasks.length || whole.params.parts.some((t, i) => t !== tasks[i]))
      known.whole = whole = immutable(task(wholeId, WHOLE_QUERY, { analysis, parts: tasks }));
    this.queries.setInputs(inputs);
    let runId;
    try {
      const { value: value2, run: run2 } = yield* CompilationRun.querySteps(
        this.queries,
        `${name} of ${subject.id}@${subject.revision}`,
        (id) => {
          runId = id;
          this.partsByRun.set(id, now);
          return whole;
        },
        { trace: "summary" }
      );
      return {
        value: value2,
        report: {
          partition,
          run: run2.id,
          total: tasks.length,
          computed: now.computed,
          combined: now.combined
        }
      };
    } catch (error) {
      let cause = error;
      while (cause instanceof CompileError && cause.cause !== void 0) cause = cause.cause;
      throw cause;
    } finally {
      if (runId !== void 0) this.partsByRun.delete(runId);
    }
  }
  snapshotArtifact(subject, type) {
    const captured2 = immutable(subject);
    if (!captured2 || typeof captured2 !== "object" || typeof captured2.kind !== "string" || !captured2.kind.trim() || typeof captured2.schemaVersion !== "string" || !captured2.schemaVersion.trim())
      throw new ContractError("artifact", "Expected a versioned artifact");
    const ir = type ?? (this.registry.has(
      {
        id: captured2.kind,
        version: captured2.schemaVersion
      },
      "ir"
    ) ? this.registry.get(
      {
        id: captured2.kind,
        version: captured2.schemaVersion
      },
      "ir"
    ) : {
      id: captured2.kind,
      version: captured2.schemaVersion,
      category: "ir",
      description: "Artifact envelope",
      validate: JsonValue.validate
    });
    validateArtifact(ir, captured2);
    return captured2;
  }
  id(prefix) {
    return `${prefix}-${++this.serial}`;
  }
  event(frame, type, data, definition, subject) {
    const e = immutable({
      sequence: this.events.length + 1,
      type,
      data,
      ...definition ? { definition: definitionRef(definition) } : {},
      ...subject ? { subject } : {}
    });
    this.events.push(e);
    frame?.events.push(e);
  }
  freshFrame(store = this.store, parent) {
    return {
      deps: [],
      stack: [],
      store,
      events: parent?.events ?? [],
      analyses: parent?.analyses ?? /* @__PURE__ */ new Set(),
      facts: parent?.facts ?? /* @__PURE__ */ new Set(),
      active: true,
      cacheable: true,
      pending: /* @__PURE__ */ new Set(),
      ...parent ? { parent } : {}
    };
  }
  epochKey(definition, subject) {
    return canonical({
      definition: definitionRef(definition),
      id: subject.id,
      revision: subject.revision,
      kind: subject.kind,
      schemaVersion: subject.schemaVersion
    });
  }
  epoch(definition, subject) {
    return this.epochs.get(this.epochKey(definition, subject)) ?? 0;
  }
  epochValid(record2) {
    const definition = "analysis" in record2 ? record2.analysis : record2.property, key2 = this.epochKey(definition, {
      id: record2.subject.artifact,
      revision: record2.subject.revision,
      kind: record2.subjectKind,
      schemaVersion: record2.subjectSchemaVersion
    });
    return record2.invalidationEpoch === (this.epochs.get(key2) ?? 0);
  }
  analysisKey(d, a, params) {
    return fingerprint({
      analysis: definitionRef(d),
      input: definitionRef(d.input),
      output: definitionRef(d.output),
      subject: subjectKey(a),
      params
    });
  }
  propertyKey(d, a) {
    return fingerprint({
      property: definitionRef(d),
      checker: definitionRef(d.check),
      subject: subjectKey(a)
    });
  }
  lookupAnalysis(key2, store) {
    return store.analyses.get(key2) ?? this.store.analyses.get(key2);
  }
  lookupFact(key2, store) {
    return store.facts.get(key2) ?? this.store.facts.get(key2);
  }
  validDependencies(dependencies2, store, seen = /* @__PURE__ */ new Set(), commit = false) {
    for (const d of dependencies2) {
      if (d.type === "analysis") {
        const key2 = `a:${d.recordId}`;
        if (seen.has(key2)) return false;
        const r = commit ? store.analysisHistory.get(d.recordId) ?? this.store.analysisHistory.get(d.recordId) : this.lookupAnalysis(d.key, store);
        if (!r || r.id !== d.recordId || !r.valid || !this.epochValid(r)) return false;
        const next = new Set(seen);
        next.add(key2);
        if (!this.validDependencies(r.dependencies, store, next, commit)) return false;
      } else {
        const key2 = `p:${d.factId}`;
        if (seen.has(key2)) return false;
        const f = commit ? store.factHistory.get(d.factId) ?? this.store.factHistory.get(d.factId) : this.lookupFact(d.key, store);
        if (!f || f.id !== d.factId || !f.valid || !this.epochValid(f)) return false;
        const next = new Set(seen);
        next.add(key2);
        if (!this.validDependencies(f.dependencies, store, next, commit)) return false;
      }
    }
    return true;
  }
  isActive(frame) {
    for (let current = frame; current; current = current.parent)
      if (!current.active) return false;
    return true;
  }
  checkActive(frame) {
    if (!this.isActive(frame)) throw new ContractError("closed-context", "Contract context is closed");
  }
  context(frame) {
    const ensure = () => this.checkActive(frame);
    const track = (promise) => {
      frame.pending.add(promise);
      void promise.then(
        () => frame.pending.delete(promise),
        () => {
          frame.pending.delete(promise);
          if (this.isActive(frame)) {
            frame.cacheable = false;
            this.event(frame, "cache.disabled", { reason: "A requested semantic dependency failed" });
          }
        }
      );
      return promise;
    };
    return {
      analysis: (d, a, params = null) => {
        ensure();
        return track(this.analyseInternal(d, a, params, frame).then((r) => r.value));
      },
      check: (d, a) => {
        ensure();
        return track(this.checkInternal(d, a, frame));
      },
      checkInvariant: (d, values) => {
        ensure();
        return track(this.invariantInternal(d, values, frame));
      },
      require: (d, a) => {
        ensure();
        return track(
          this.checkInternal(d, a, frame).then((f) => {
            if (!f.ok || f.assurance === "declared")
              throw new ContractError("property-required", `${d.id} failed: ${f.reason}`);
            return f;
          })
        );
      },
      properties: (a) => {
        ensure();
        frame.cacheable = false;
        this.event(frame, "cache.disabled", {
          reason: "Property-set introspection observes presence and absence of facts"
        });
        return this.propertiesInternal(a, frame.store);
      },
      explainProperty: (d, a) => {
        ensure();
        frame.cacheable = false;
        this.event(frame, "cache.disabled", {
          reason: "Property explanation introspection observes fact-store state"
        });
        return this.explainInternal(d, a, frame.store);
      },
      record: (label, data) => {
        ensure();
        this.event(frame, "evidence", {
          label,
          data
        });
      }
    };
  }
  drain(frame) {
    return driveAsync(this.drainSteps(frame));
  }
  *drainSteps(frame) {
    if (!frame.pending.size) return;
    yield Promise.allSettled([...frame.pending]);
    throw new ContractError(
      "unawaited-analysis",
      "All requested analyses and property checks must be awaited before returning"
    );
  }
  reusable(deps, store, seen = /* @__PURE__ */ new Set()) {
    for (const d of deps) {
      if (d.type === "analysis") {
        if (seen.has(d.recordId)) return false;
        const r = this.lookupAnalysis(d.key, store);
        if (!r || !r.cacheable || !this.reusable(r.dependencies, store, /* @__PURE__ */ new Set([...seen, d.recordId])))
          return false;
      } else if (d.type === "property") {
        const f = this.lookupFact(d.key, store);
        if (!f || !this.reusable(f.dependencies, store, seen)) return false;
      }
    }
    return true;
  }
  async analyse(definition, subject, params = null) {
    return this.analyseInternal(definition, subject, params);
  }
  /**
   * IRWB-051-C: `analyse` for a caller that cannot wait. The cache, the record and the events are `analyse`'s (both
   * drive `analyseSteps`). It answers pure analyses: `run` returns a value and leaves no request pending. For any
   * other analysis it throws and records nothing.
   */
  analyseSync(definition, subject, params = null) {
    return driveSync(this.analyseSteps(definition, subject, params), `Analysis ${definition.id}`);
  }
  /** `analyse` as steps, for a runner that is itself driven synchronously or asynchronously (steps.ts). */
  analyseSteps(definition, subject, params = null) {
    return this.analyseFrom(definition, subject, params);
  }
  analyseInternal(definition, subject, params, parent) {
    return driveAsync(this.analyseFrom(definition, subject, params, parent));
  }
  *analyseFrom(definition, subject, params, parent) {
    if (parent) this.checkActive(parent);
    this.registry.register(definition);
    subject = this.snapshotArtifact(subject, definition.input);
    const captured2 = immutable(params), epoch = this.epoch(definition, subject), key2 = this.analysisKey(definition, subject, captured2), store = parent?.store ?? this.store;
    if (parent?.stack.includes(`a:${key2}`))
      throw new ContractError("analysis-cycle", `Analysis dependency cycle involving ${definition.id}`);
    const current = this.lookupAnalysis(key2, store);
    if (current && current.cacheable && current.valid && this.epochValid(current) && this.validDependencies(current.dependencies, store) && this.reusable(current.dependencies, store)) {
      if (parent) {
        uniquePush(parent.deps, {
          type: "analysis",
          key: key2,
          recordId: current.id
        });
        parent.analyses.add(current.id);
      }
      this.event(
        parent,
        "analysis.reused",
        {
          recordId: current.id,
          reason: "Exact revision, definition version and dependencies remain valid"
        },
        definition,
        ref2(subject)
      );
      return current;
    }
    const frame = this.freshFrame(store, parent);
    frame.stack = [...parent?.stack ?? [], `a:${key2}`];
    try {
      const separation = separationOf(definition), byParts2 = separation && (yield* this.answerByParts(definition, separation, subject, captured2));
      const value2 = immutable(
        byParts2 ? byParts2.value : yield* wait(definition.run(this.context(frame), immutable(subject), captured2))
      );
      yield* this.drainSteps(frame);
      validateOnce(definition.output.validate, value2, void 0, definition.output);
      this.checkActive(frame);
      if (this.epoch(definition, subject) !== epoch)
        throw new ContractError("invalidated-analysis", "Analysis was invalidated while it was computing");
      const record2 = immutable({
        id: `analysis-${fingerprint({
          key: key2,
          value: value2,
          epoch,
          deps: frame.deps,
          generation: (current?.generation ?? 0) + 1,
          cacheable: frame.cacheable
        }).slice(0, 24)}`,
        key: key2,
        analysis: definitionRef(definition),
        subject: ref2(subject),
        subjectKind: subject.kind,
        subjectSchemaVersion: subject.schemaVersion,
        params: captured2,
        value: value2,
        invalidationEpoch: epoch,
        cacheable: frame.cacheable,
        dependencies: frame.deps,
        assurance: "checked",
        valid: true,
        generation: (current?.generation ?? 0) + 1
      });
      store.analyses.set(key2, record2);
      store.analysisHistory.set(record2.id, record2);
      frame.analyses.add(record2.id);
      if (parent && !record2.cacheable) parent.cacheable = false;
      if (parent)
        uniquePush(parent.deps, {
          type: "analysis",
          key: key2,
          recordId: record2.id
        });
      this.event(
        frame,
        "analysis.computed",
        {
          recordId: record2.id,
          reason: current ? "Previous dependencies or explicit validity changed" : "No cached analysis",
          ...byParts2 ? { parts: byParts2.report } : {}
        },
        definition,
        ref2(subject)
      );
      return record2;
    } finally {
      try {
        if (frame.pending.size) yield Promise.allSettled([...frame.pending]);
      } finally {
        frame.active = false;
      }
    }
  }
  hasAnalysis(definition, subject, params = null) {
    this.registry.register(definition);
    validateArtifact(definition.input, subject);
    const record2 = this.lookupAnalysis(this.analysisKey(definition, subject, params), this.store);
    return !!record2 && record2.cacheable && record2.valid && this.epochValid(record2) && this.validDependencies(record2.dependencies, this.store) && this.reusable(record2.dependencies, this.store);
  }
  invalidate(definition, subject, reason = "Explicit invalidation") {
    const epochKey = this.epochKey(definition, subject);
    this.epochs.set(epochKey, (this.epochs.get(epochKey) ?? 0) + 1);
    let count = 0;
    const records = definition.category === "analysis" ? this.store.analyses : this.store.facts;
    for (const [key2, record2] of records) {
      const d = "analysis" in record2 ? record2.analysis : record2.property;
      if (d.id === definition.id && d.version === definition.version && sameRef(record2.subject, subject)) {
        const next = immutable({
          ...record2,
          valid: false,
          invalidation: reason
        });
        if ("analysis" in next) {
          this.store.analyses.set(key2, next);
          this.store.analysisHistory.set(next.id, next);
        } else {
          this.store.facts.set(key2, next);
          this.store.factHistory.set(next.id, next);
        }
        count++;
      }
    }
    this.event(
      void 0,
      "information.invalidated",
      {
        reason,
        count
      },
      definition,
      ref2(subject)
    );
    return count;
  }
  async check(property, subject) {
    return this.checkInternal(property, subject);
  }
  checkInternal(property, subject, parent) {
    return driveAsync(this.checkFrom(property, subject, parent));
  }
  *checkFrom(property, subject, parent) {
    if (parent) this.checkActive(parent);
    this.registry.register(property);
    subject = this.snapshotArtifact(subject, property.subject);
    const epoch = this.epoch(property, subject), key2 = this.propertyKey(property, subject), store = parent?.store ?? this.store;
    if (parent?.stack.includes(`p:${key2}`))
      throw new ContractError("property-cycle", `Property dependency cycle involving ${property.id}`);
    const current = this.lookupFact(key2, store);
    if (current && current.assurance !== "declared" && current.valid && this.epochValid(current) && this.validDependencies(current.dependencies, store) && this.reusable(current.dependencies, store)) {
      if (parent) {
        uniquePush(parent.deps, {
          type: "property",
          key: key2,
          factId: current.id
        });
        parent.facts.add(current.id);
      }
      this.event(
        parent,
        "property.reused",
        {
          factId: current.id,
          assurance: current.assurance
        },
        property,
        ref2(subject)
      );
      return current;
    }
    const frame = this.freshFrame(store, parent);
    frame.stack = [...parent?.stack ?? [], `p:${key2}`];
    try {
      const analysis = yield* this.analyseFrom(property.check, subject, null, frame), result = checkResult(analysis.value);
      this.checkActive(frame);
      if (this.epoch(property, subject) !== epoch)
        throw new ContractError(
          "invalidated-property",
          "Property was invalidated while its checker was computing"
        );
      const fact = immutable({
        id: `fact-${fingerprint({
          key: key2,
          epoch,
          analysis: analysis.id,
          result,
          assurance: analysis.assurance
        }).slice(0, 24)}`,
        key: key2,
        property: definitionRef(property),
        checker: definitionRef(property.check),
        subject: ref2(subject),
        subjectKind: subject.kind,
        subjectSchemaVersion: subject.schemaVersion,
        ok: result.ok,
        invalidationEpoch: epoch,
        assurance: analysis.assurance,
        valid: true,
        reason: result.reason ?? (result.ok ? "Dynamically checked" : "Checker rejected the proposition"),
        evidence: result.evidence ?? null,
        dependencies: frame.deps,
        analysisRecord: analysis.id
      });
      store.facts.set(key2, fact);
      store.factHistory.set(fact.id, fact);
      frame.facts.add(fact.id);
      if (parent)
        uniquePush(parent.deps, {
          type: "property",
          key: key2,
          factId: fact.id
        });
      this.event(
        frame,
        "property.checked",
        {
          factId: fact.id,
          ok: fact.ok,
          assurance: fact.assurance
        },
        property,
        ref2(subject)
      );
      return fact;
    } finally {
      try {
        if (frame.pending.size) yield Promise.allSettled([...frame.pending]);
      } finally {
        frame.active = false;
      }
    }
  }
  properties(subject) {
    return this.propertiesInternal(subject, this.store);
  }
  propertiesInternal(subject, store) {
    subject = this.snapshotArtifact(subject);
    const all2 = new Map([...this.store.facts, ...store.facts]);
    return [...all2.values()].filter(
      (f) => sameRef(f.subject, subject) && f.subjectKind === subject.kind && f.subjectSchemaVersion === subject.schemaVersion
    ).map(
      (f) => immutable({
        ...f,
        valid: f.valid && this.epochValid(f) && this.validDependencies(f.dependencies, store)
      })
    );
  }
  explainProperty(property, subject) {
    return this.explainInternal(property, subject, this.store);
  }
  explainInternal(property, subject, store) {
    this.registry.register(property);
    subject = this.snapshotArtifact(subject, property.subject);
    const fact = this.lookupFact(this.propertyKey(property, subject), store);
    return immutable({
      property: definitionRef(property),
      checker: definitionRef(property.check),
      subject: ref2(subject),
      available: !!fact,
      valid: !!fact && fact.valid && this.epochValid(fact) && this.validDependencies(fact.dependencies, store),
      fact: fact ?? null,
      reason: !fact ? "No fact for this exact property, checker version and artifact revision" : fact.assurance === "declared" ? "Declaration is not verification" : fact.valid && this.epochValid(fact) && this.validDependencies(fact.dependencies, store) ? "Evidence and dependencies remain valid" : "Evidence was invalidated or a dependency changed"
    });
  }
  declare(property, subject, reason) {
    this.registry.register(property);
    validateArtifact(property.subject, subject);
    const epochKey = this.epochKey(property, subject);
    this.epochs.set(epochKey, (this.epochs.get(epochKey) ?? 0) + 1);
    const key2 = this.propertyKey(property, subject), fact = immutable({
      id: this.id("declaration"),
      key: key2,
      property: definitionRef(property),
      checker: definitionRef(property.check),
      subject: ref2(subject),
      subjectKind: subject.kind,
      subjectSchemaVersion: subject.schemaVersion,
      ok: false,
      invalidationEpoch: this.epoch(property, subject),
      assurance: "declared",
      valid: true,
      reason,
      evidence: null,
      dependencies: []
    });
    this.store.facts.set(key2, fact);
    this.store.factHistory.set(fact.id, fact);
    this.event(
      void 0,
      "property.declared",
      {
        factId: fact.id,
        reason
      },
      property,
      ref2(subject)
    );
    return fact;
  }
  async recordProof(property, subject, certificate2) {
    if (!property.proofVerifier)
      throw new ContractError("proof-verifier", "Property has no external proof verifier");
    this.registry.register(property);
    subject = this.snapshotArtifact(subject, property.subject);
    certificate2 = immutable(certificate2);
    const epoch = this.epoch(property, subject);
    const analysis = await this.analyse(property.proofVerifier, subject, certificate2), checked = checkResult(analysis.value);
    if (!checked.ok)
      throw new ContractError("proof-rejected", checked.reason ?? "External verifier rejected proof");
    if (this.epoch(property, subject) !== epoch)
      throw new ContractError("invalidated-property", "Property was invalidated during proof verification");
    const epochKey = this.epochKey(property, subject);
    this.epochs.set(epochKey, epoch + 1);
    const key2 = this.propertyKey(property, subject), fact = immutable({
      id: this.id("proof"),
      key: key2,
      property: definitionRef(property),
      checker: definitionRef(property.check),
      subject: ref2(subject),
      subjectKind: subject.kind,
      subjectSchemaVersion: subject.schemaVersion,
      ok: true,
      invalidationEpoch: epoch + 1,
      assurance: "proof",
      valid: true,
      reason: checked.reason ?? "External proof verifier accepted certificate",
      evidence: {
        certificate: certificate2,
        verifier: definitionRef(property.proofVerifier),
        result: checked.evidence ?? null,
        trust: "External verifier; this framework is not a theorem prover"
      },
      dependencies: [
        {
          type: "analysis",
          key: analysis.key,
          recordId: analysis.id
        }
      ],
      analysisRecord: analysis.id
    });
    this.store.facts.set(key2, fact);
    this.store.factHistory.set(fact.id, fact);
    return fact;
  }
  async preserve(definition, from, to, correspondence, params = null) {
    return this.preserveInternal(definition, from, to, correspondence, void 0, params);
  }
  /** IRWB-051-C: `preserve` for a caller that cannot wait; it answers transfer verifiers that return a value. */
  preserveSync(definition, from, to, correspondence, params = null) {
    return driveSync(
      this.preserveFrom(definition, from, to, correspondence, void 0, params),
      `Transfer of ${definition.id}`
    );
  }
  /** `preserve` as steps (see `analyseSteps`). */
  preserveSteps(definition, from, to, correspondence, params = null) {
    return this.preserveFrom(definition, from, to, correspondence, void 0, params);
  }
  preserveInternal(definition, from, to, correspondence, parent, params = null) {
    return driveAsync(this.preserveFrom(definition, from, to, correspondence, parent, params));
  }
  *preserveFrom(definition, from, to, correspondence, parent, params = null) {
    if (parent) this.checkActive(parent);
    this.registry.register(definition);
    from = this.snapshotArtifact(from, definition.input);
    to = this.snapshotArtifact(to, definition.input);
    correspondence = immutable(correspondence);
    params = immutable(params);
    this.validateCorrespondence(correspondence, from, to, definition.input, definition.input);
    const epoch = this.epoch(definition, to), store = parent?.store ?? this.store, source = this.lookupAnalysis(this.analysisKey(definition, from, params), store);
    if (!source || !source.valid || !this.epochValid(source) || !this.validDependencies(source.dependencies, store))
      throw new ContractError("transfer-source", "A valid source analysis must exist before transfer");
    if (subjectKey(from) === subjectKey(to)) {
      if (parent) {
        uniquePush(parent.deps, {
          type: "analysis",
          key: source.key,
          recordId: source.id
        });
        parent.analyses.add(source.id);
      }
      this.event(parent, "analysis.identity-reused", { recordId: source.id }, definition, ref2(to));
      return source;
    }
    if (!definition.transfer)
      throw new ContractError("transfer-unauthorized", `Analysis ${definition.id} has no transfer rule`);
    const frame = this.freshFrame(store, parent);
    try {
      const justification = checkResult(
        yield* wait(
          definition.transfer.verify(this.context(frame), {
            from: immutable(from),
            to: immutable(to),
            record: source,
            correspondence: immutable(correspondence)
          })
        )
      );
      yield* this.drainSteps(frame);
      this.checkActive(frame);
      if (this.epoch(definition, to) !== epoch || !this.epochValid(source))
        throw new ContractError(
          "invalidated-transfer",
          "Analysis was invalidated while its transfer was checked"
        );
      if (!justification.ok)
        throw new ContractError(
          "transfer-rejected",
          justification.reason ?? "Correspondence did not justify analysis transfer"
        );
      uniquePush(frame.deps, {
        type: "analysis",
        key: source.key,
        recordId: source.id
      });
      const key2 = this.analysisKey(definition, to, params), record2 = immutable({
        ...source,
        value: source.value,
        id: this.id("transfer"),
        key: key2,
        subject: ref2(to),
        subjectKind: to.kind,
        subjectSchemaVersion: to.schemaVersion,
        dependencies: frame.deps,
        assurance: "transferred",
        invalidationEpoch: epoch,
        cacheable: source.cacheable && frame.cacheable,
        valid: true,
        generation: (this.lookupAnalysis(key2, store)?.generation ?? 0) + 1,
        transfer: {
          rule: {
            id: definition.transfer.id,
            version: definition.transfer.version
          },
          sourceRecord: source.id,
          correspondence,
          evidence: justification.evidence ?? null
        }
      });
      store.analyses.set(key2, record2);
      store.analysisHistory.set(record2.id, record2);
      frame.analyses.add(record2.id);
      if (parent && !record2.cacheable) parent.cacheable = false;
      if (parent)
        uniquePush(parent.deps, {
          type: "analysis",
          key: key2,
          recordId: record2.id
        });
      this.event(
        frame,
        "analysis.transferred",
        {
          recordId: record2.id,
          sourceRecord: source.id,
          rule: record2.transfer.rule
        },
        definition,
        ref2(to)
      );
      return record2;
    } finally {
      try {
        if (frame.pending.size) yield Promise.allSettled([...frame.pending]);
      } finally {
        frame.active = false;
      }
    }
  }
  validatePorts(ports2, values) {
    if (!values || typeof values !== "object" || Array.isArray(values))
      throw new ContractError("ports", "Expected named port values");
    const entries = values;
    if (Object.keys(entries).length !== Object.keys(ports2).length)
      throw new ContractError("ports", "Port names do not match contract");
    for (const [name, type] of Object.entries(ports2)) {
      if (!Object.hasOwn(entries, name)) throw new ContractError("ports", `Missing port ${name}`);
      if (type.category === "ir") validateArtifact(type, entries[name]);
      else {
        const validateValue = type.validate;
        validateValue(entries[name]);
        canonical(entries[name]);
      }
    }
  }
  validateCorrespondence(c, from, to, sourceType, targetType, coverage) {
    const failure = correspondenceFailure(c, from, to, { source: sourceType, target: targetType }, coverage);
    if (failure !== void 0) throw new ContractError("correspondence", failure);
  }
  async checkInvariant(definition, inputs) {
    return this.invariantInternal(definition, inputs);
  }
  invariantInternal(definition, inputs, parent) {
    return driveAsync(this.invariantFrom(definition, inputs, parent));
  }
  *invariantFrom(definition, inputs, parent) {
    if (parent) this.checkActive(parent);
    this.registry.register(definition);
    const captured2 = immutable(inputs);
    this.validatePorts(definition.inputs, captured2);
    const key2 = `invariant:${fingerprint({
      definition: definitionRef(definition),
      inputs: Object.fromEntries(
        Object.entries(captured2).map(([name, value2]) => {
          const a = value2;
          return [
            name,
            definition.inputs[name]?.category === "ir" ? { id: a.id, kind: a.kind, schemaVersion: a.schemaVersion, revision: a.revision } : value2
          ];
        })
      )
    })}`;
    if (parent?.stack.includes(key2))
      throw new ContractError("invariant-cycle", `Invariant cycle involving ${definition.id}`);
    const frame = this.freshFrame(parent?.store ?? this.store, parent);
    frame.stack = [...parent?.stack ?? [], key2];
    try {
      const result = checkResult(yield* wait(definition.check(this.context(frame), captured2)));
      yield* this.drainSteps(frame);
      this.checkActive(frame);
      if (parent) {
        for (const dependency of frame.deps) uniquePush(parent.deps, dependency);
        if (!frame.cacheable) parent.cacheable = false;
      }
      const evidence = immutable({
        phase: "query",
        definition: definitionRef(definition),
        ok: result.ok,
        assurance: assuranceOf(result.evidence),
        reason: result.reason ?? (result.ok ? "Invariant checked" : "Invariant rejected"),
        evidence: result.evidence ?? null
      });
      this.event(
        frame,
        "invariant.checked",
        {
          inputs: captured2,
          result: evidence
        },
        definition
      );
      return evidence;
    } finally {
      try {
        if (frame.pending.size) yield Promise.allSettled([...frame.pending]);
      } finally {
        frame.active = false;
      }
    }
  }
  *condition(condition, phase, inputs, outputs, frame) {
    const select = (s) => (s.from === "inputs" ? inputs : outputs)[s.port];
    if ("property" in condition) {
      const subject = select(condition.subject), fact = yield* this.checkFrom(condition.property, subject, frame);
      return immutable({
        phase,
        definition: definitionRef(condition.property),
        ok: fact.ok,
        assurance: fact.assurance,
        reason: fact.reason,
        evidence: fact.evidence,
        subject: fact.subject,
        factId: fact.id
      });
    }
    const values = Object.fromEntries(Object.entries(condition.bindings).map(([k, s]) => [k, select(s)]));
    const result = yield* this.invariantFrom(condition.invariant, values, frame);
    return immutable({
      ...result,
      phase
    });
  }
  verifyTransformation(before, after, contract, correspondence = [], options = {}) {
    return driveAsync(this.verifyTransformationSteps(before, after, contract, correspondence, options));
  }
  /**
   * IRWB-052: `verifyTransformation` for a caller that cannot wait. The execution, its checks and its facts are
   * recorded as `verifyTransformation` records them (both drive `verifyTransformationSteps`). It answers contracts
   * whose conditions return values; at a condition that answers with a promise it throws, and the execution is
   * rolled back.
   */
  verifyTransformationSync(before, after, contract, correspondence = [], options = {}) {
    return driveSync(
      this.verifyTransformationSteps(before, after, contract, correspondence, options),
      `Contract ${contract.id}`
    );
  }
  /**
   * `verifyTransformation` as steps, for a runner driven synchronously or asynchronously (steps.ts): the
   * preconditions on `before`, then the outputs, their correspondences, preservations and postconditions, in an
   * overlay of the analysis and fact stores that `commit` publishes and `rollback` / `fail` discard.
   *
   * The cleanup rule (IRWB-052): a synchronous driver abandons a run with `return()`, which runs `finally` and no
   * `catch`. So the `finally` here rolls back a verification that neither finished nor failed; otherwise its
   * execution would stay `prepared` and its frame active.
   *
   * IRWB-095: this was `beginFrom` (the v6 transaction) and its `verifySteps`; the transaction a caller could run a
   * body in between them, and `execute`, are gone.
   */
  *verifyTransformationSteps(before, after, contract, correspondence = [], options = {}) {
    const definition = contract, captured2 = immutable(before), outputs = immutable(after), capturedCorrespondence = immutable(correspondence);
    options = immutable(options);
    this.registry.register(definition);
    const overlay = {
      analyses: /* @__PURE__ */ new Map(),
      facts: /* @__PURE__ */ new Map(),
      analysisHistory: /* @__PURE__ */ new Map(),
      factHistory: /* @__PURE__ */ new Map()
    }, frame = this.freshFrame(overlay), checks = [], correspondences = [];
    const execution = {
      id: options.id ?? this.id("contract"),
      transformation: definitionRef(definition),
      descriptor: describeDefinition(definition),
      status: "prepared",
      cached: options.cached ?? false,
      cacheReason: options.cached ? "Compiler reused an artifact; semantic checks still run" : "New transformation verification",
      inputs: captured2,
      dependencies: [],
      checks,
      analyses: [],
      facts: [],
      correspondence: correspondences,
      events: frame.events,
      ...options.invocationId ? { invocationId: options.invocationId } : {},
      ...options.runId ? { runId: options.runId } : {}
    };
    this.executions.push(execution);
    let prepared = false, closed = false;
    const refresh = () => {
      execution.dependencies = immutable(frame.deps);
      execution.analyses = [...frame.analyses];
      execution.facts = [...frame.facts];
    };
    const discard = () => {
      for (const [id, a] of overlay.analysisHistory)
        if (!this.store.analysisHistory.has(id))
          this.store.analysisHistory.set(
            id,
            immutable({
              ...a,
              valid: false,
              invalidation: "Discarded provisional transaction"
            })
          );
      for (const [id, f] of overlay.factHistory)
        if (!this.store.factHistory.has(id))
          this.store.factHistory.set(
            id,
            immutable({
              ...f,
              valid: false,
              invalidation: "Discarded provisional transaction"
            })
          );
    };
    const rollback = (reason = "Transformation was not committed") => {
      if (closed && execution.status === "accepted")
        throw new ContractError("committed-transaction", "Cannot roll back an accepted transformation");
      if (closed) return;
      closed = true;
      frame.active = false;
      discard();
      execution.status = "rolled-back";
      execution.error = {
        code: "rolled-back",
        message: reason
      };
      refresh();
      this.event(frame, "transformation.rolled-back", { reason }, definition);
    };
    const fail = (error) => {
      if (closed) {
        if (execution.status === "accepted")
          throw new ContractError("committed-transaction", "Cannot fail an accepted transformation");
        return;
      }
      closed = true;
      frame.active = false;
      discard();
      execution.status = error instanceof ContractError ? "rejected" : "failed";
      execution.error = {
        code: error instanceof ContractError ? error.code : "contract-error",
        message: error instanceof Error ? error.message : String(error)
      };
      refresh();
      this.event(frame, "transformation.rejected", execution.error, definition);
    };
    try {
      this.validatePorts(definition.inputs, captured2);
      for (const c of definition.requires) {
        const check = yield* this.condition(c, "requires", captured2, {}, frame);
        checks.push(check);
        if (!check.ok || check.assurance === "declared")
          throw new ContractError("precondition", `${check.definition.id}: ${check.reason}`);
      }
      this.validatePorts(definition.outputs, outputs);
      execution.outputs = outputs;
      execution.cacheReason = execution.cached ? "Cached computational output; current contract checks and body dependencies were revalidated" : "Computed output; current contract checked before acceptance";
      if (execution.cached && definition.cache === "never")
        throw new ContractError("cache-policy", "This transformation forbids cached output acceptance");
      for (const c of capturedCorrespondence) {
        if (correspondences.some((x) => x.id === c.id))
          throw new ContractError("correspondence", "Duplicate correspondence id");
        correspondences.push(immutable(c));
      }
      for (const requirement of definition.correspondence) {
        const c = correspondences.find((x) => x.id === requirement.id);
        if (!c) throw new ContractError("correspondence", `Missing correspondence ${requirement.id}`);
        this.validateCorrespondence(
          c,
          captured2[requirement.from],
          outputs[requirement.to],
          definition.inputs[requirement.from],
          definition.outputs[requirement.to],
          requirement.coverage ?? "nonempty"
        );
        if (requirement.relation && c.relation !== requirement.relation)
          throw new ContractError("correspondence", "Correspondence relation does not match its declaration");
        checks.push({
          phase: "correspondence",
          definition: {
            id: requirement.id,
            version: "1"
          },
          ok: true,
          assurance: "checked",
          reason: "Exact input/output revisions and relation match",
          evidence: c
        });
      }
      for (const p of definition.preserves) {
        const from = captured2[p.from], to = outputs[p.to], source = yield* this.checkFrom(p.property, from, frame);
        if (!source.ok)
          throw new ContractError("preservation-source", `Cannot preserve false property ${p.property.id}`);
        if (p.mode === "transfer") {
          const correspondence2 = correspondences.find((c) => c.id === p.correspondence);
          if (!correspondence2)
            throw new ContractError("correspondence", `Missing transfer correspondence ${p.correspondence}`);
          yield* this.preserveFrom(p.property.check, from, to, correspondence2, frame);
        }
        const fact = yield* this.checkFrom(p.property, to, frame), check = {
          phase: "preserves",
          definition: definitionRef(p.property),
          ok: fact.ok,
          assurance: fact.assurance,
          reason: fact.reason,
          evidence: fact.evidence,
          subject: fact.subject,
          factId: fact.id
        };
        checks.push(check);
        if (!fact.ok) throw new ContractError("preservation-failed", `${p.property.id} was not preserved`);
      }
      for (const [phase, conditions] of [
        ["ensures", definition.ensures],
        ["establishes", definition.establishes]
      ])
        for (const c of conditions) {
          const check = yield* this.condition(c, phase, captured2, outputs, frame);
          checks.push(check);
          if (!check.ok || check.assurance === "declared")
            throw new ContractError("postcondition", `${check.definition.id}: ${check.reason}`);
        }
      this.checkActive(frame);
      prepared = true;
      refresh();
      this.event(frame, "transformation.prepared", { checks: checks.length }, definition);
    } catch (error) {
      fail(error);
      throw error;
    } finally {
      if (!prepared && !closed) rollback("Abandoned at an asynchronous step by a synchronous driver");
    }
    const self = this;
    const accepted = {
      outputs,
      get execution() {
        refresh();
        return immutable(execution);
      },
      commit: () => {
        if (closed) throw new ContractError("transaction-state", "Transaction is already closed");
        if (!self.validDependencies(frame.deps, overlay, /* @__PURE__ */ new Set(), true)) {
          const e = new ContractError("stale-evidence", "A semantic dependency changed before commit");
          fail(e);
          throw e;
        }
        for (const [k, v] of overlay.analyses) self.store.analyses.set(k, v);
        for (const [k, v] of overlay.facts) self.store.facts.set(k, v);
        for (const [k, v] of overlay.analysisHistory) self.store.analysisHistory.set(k, v);
        for (const [k, v] of overlay.factHistory) self.store.factHistory.set(k, v);
        closed = true;
        frame.active = false;
        execution.status = "accepted";
        refresh();
        self.event(frame, "transformation.accepted", { outputs: Object.keys(outputs) }, definition);
        return immutable(execution);
      },
      rollback,
      fail
    };
    if (!options.deferCommit) accepted.commit();
    return accepted;
  }
  snapshot() {
    const analyses = [...this.store.analysisHistory.values()].map(
      (a) => immutable({
        ...a,
        valid: a.valid && this.epochValid(a) && this.validDependencies(a.dependencies, this.store)
      })
    ), facts = [...this.store.factHistory.values()].map(
      (f) => immutable({
        ...f,
        valid: f.valid && this.epochValid(f) && this.validDependencies(f.dependencies, this.store)
      })
    );
    return immutable({
      formatVersion: 1,
      definitions: this.registry.list(),
      analyses,
      facts,
      executions: this.executions,
      events: this.events
    });
  }
};

// ../wesen/cw-r5/src/framework/contracts/differential.ts
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function differential(spec) {
  if (!(spec.count > 0 && Number.isInteger(spec.count)))
    throw new Error("Differential check needs a positive case count");
  if (!(spec.baseline in spec.inputs) || !(spec.subject in spec.inputs) || spec.baseline === spec.subject)
    throw new Error("Differential check needs distinct baseline and subject ports");
  const seed = spec.seed ?? 1, maxCx = spec.maxCounterexamples ?? 5;
  const result = (evidence) => ({
    ok: evidence.verdict === "holds",
    reason: evidence.reason,
    evidence
  });
  const inv = defineInvariant({
    id: spec.id,
    version: spec.version,
    description: spec.description,
    inputs: spec.inputs,
    check(_ctx, inputs) {
      const evidence = drive(differentialSteps(spec, inputs, seed, maxCx));
      return evidence instanceof Promise ? evidence.then(result) : result(evidence);
    }
  });
  const out = Object.assign(/* @__PURE__ */ Object.create(null), inv, {
    method: "sampled"
  });
  SPECS.set(out, spec);
  return out;
}
var SPECS = /* @__PURE__ */ new WeakMap();
function differentialSpec(inv) {
  const spec = SPECS.get(inv);
  if (!spec) throw new Error(`${inv.id} is not a differential invariant of this realm`);
  return spec;
}
var REUSE = /* @__PURE__ */ new Map();
var IN_FLIGHT = /* @__PURE__ */ new Map();
var reuseMax = 4;
var reuseEnabled = true;
function reserveDifferentialReuse(entries) {
  if (entries > reuseMax) reuseMax = entries;
  return reuseMax;
}
var STATS = { baselineRuns: 0, subjectRuns: 0, replayed: 0, delegated: 0 };
function caseDigest(cases) {
  function encode(value2) {
    if (value2 === null) return ["null"];
    if (typeof value2 === "number") return ["number", Object.is(value2, -0) ? "-0" : String(value2)];
    if (typeof value2 === "string" || typeof value2 === "boolean" || typeof value2 === "bigint" || value2 === void 0)
      return [typeof value2, String(value2)];
    if (ArrayBuffer.isView(value2)) {
      const bytes = new Uint8Array(value2.buffer, value2.byteOffset, value2.byteLength);
      return [
        "view",
        Object.getPrototypeOf(value2).constructor.name,
        Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
      ];
    }
    if (value2 instanceof ArrayBuffer)
      return ["buffer", Array.from(new Uint8Array(value2), (b) => b.toString(16).padStart(2, "0")).join("")];
    if (Array.isArray(value2)) return ["array", value2.map(encode)];
    if (value2 instanceof Date) return ["date", String(value2.getTime())];
    if (value2 instanceof Map) return ["map", [...value2].map(([k, v]) => [encode(k), encode(v)])];
    if (value2 instanceof Set) return ["set", [...value2].map(encode)];
    if (typeof value2 === "object")
      return [
        "object",
        Object.keys(value2).sort().map((k) => [k, encode(value2[k])])
      ];
    throw new Error("Unsupported differential case value");
  }
  return sha256Parts(cases.map((c) => fingerprint(encode(c))));
}
function prepare(spec, inputs, seed) {
  const bk = reuseEnabled ? spec.baselineKey?.(inputs) : void 0;
  if (bk === void 0) return { cases: spec.cases(inputs, (spec.random ?? seededRandom)(seed), spec.count) };
  const caseKey = spec.caseInputsKey?.(inputs);
  const key2 = JSON.stringify([spec.id, spec.version, seed, spec.count, bk, caseKey]);
  let reuse = REUSE.get(key2);
  if (reuse) {
    if (caseKey === void 0) {
      const current = spec.cases(inputs, (spec.random ?? seededRandom)(seed), spec.count);
      if (reuse.caseDigest !== caseDigest(current))
        throw new ContractError("baseline-key", `Differential baseline key ${bk} produced different cases`);
    }
    REUSE.delete(key2);
  } else {
    const cases = spec.cases(inputs, (spec.random ?? seededRandom)(seed), spec.count);
    reuse = {
      key: key2,
      cases,
      caseDigest: caseKey === void 0 ? caseDigest(cases) : void 0,
      outcomes: [],
      verdicts: /* @__PURE__ */ new Map()
    };
  }
  REUSE.set(key2, reuse);
  while (REUSE.size > reuseMax) REUSE.delete(REUSE.keys().next().value);
  return { cases: reuse.cases, reuse };
}
var AGREE = Object.freeze({ v: "agree" });
var INCONCLUSIVE = Object.freeze({ v: "inconclusive" });
function decideCase(spec, inputs, kase, index, outcomes) {
  let a = outcomes?.[index];
  if (a === void 0) {
    a = spec.run("baseline", inputs[spec.baseline], kase, inputs);
    STATS.baselineRuns++;
    if (outcomes) outcomes[index] = a;
  }
  STATS.subjectRuns++;
  const b = spec.run("subject", inputs[spec.subject], kase, inputs);
  if (spec.inconclusive?.(a) || spec.inconclusive?.(b)) return INCONCLUSIVE;
  const c = spec.compare(a, b, kase);
  const verdict = typeof c === "boolean" ? { ok: c } : c;
  return verdict.ok ? AGREE : Object.freeze({ v: "disagree", reason: verdict.reason ?? "outcomes differ" });
}
function tally(spec, seed, cases, verdicts, maxCounterexamples, unavailable) {
  let agree = 0, disagree = 0, inconclusive = 0, undecided = 0;
  const counterexamples = [];
  let witness;
  for (let i = 0; i < cases.length; i++) {
    const d = verdicts[i];
    if (d === void 0) undecided++;
    else if (d.v === "inconclusive") inconclusive++;
    else if (d.v === "agree") agree++;
    else {
      disagree++;
      if (counterexamples.length < maxCounterexamples || spec.soundCompare && witness === void 0) {
        const example = {
          case: spec.describeCase ? spec.describeCase(cases[i]) : cases[i],
          reason: d.reason
        };
        witness ??= example;
        if (counterexamples.length < maxCounterexamples) counterexamples.push(example);
      }
    }
  }
  const total = cases.length, status = disagree ? "disagree" : agree && !undecided ? "agree" : "inconclusive";
  const exhaustive = status === "agree" && agree === total ? spec.exhaustive : void 0;
  const proved = exhaustive !== void 0 || status === "disagree" && spec.soundCompare === true;
  return {
    method: "sampled",
    invariant: spec.id,
    seed,
    total,
    agree,
    disagree,
    inconclusive,
    ...undecided ? { undecided } : {},
    status,
    counterexamples,
    claim: spec.id,
    verdict: status === "agree" ? "holds" : status === "disagree" ? "fails" : "unknown",
    strength: proved ? "proved" : "sampled",
    premises: exhaustive ? [exhaustive.domain] : [],
    counts: { unit: "case", holds: agree, fails: disagree, unknown: inconclusive + undecided },
    ...witness ? { witness } : {},
    reason: status === "agree" ? `${agree}/${total} sampled cases agree (${inconclusive} inconclusive)` : status === "disagree" ? `${disagree}/${total} sampled cases disagree` : undecided ? unavailable ?? `${undecided}/${total} cases undecided` : `no decided case among ${total} (all inconclusive)`
  };
}
function memoKeys(spec, inputs, cases, reuse) {
  if (!reuse || !spec.subjectKey) return new Array(cases.length).fill(void 0);
  const subject = inputs[spec.subject];
  return cases.map((c, i) => {
    const sk = spec.subjectKey(subject, c, inputs);
    return sk === void 0 ? void 0 : `${i}\0${sk}`;
  });
}
function runDifferential(spec, inputs, seed = spec.seed ?? 1, maxCounterexamples = spec.maxCounterexamples ?? 5) {
  const { cases, reuse } = prepare(spec, inputs, seed);
  const keys = memoKeys(spec, inputs, cases, reuse);
  const verdicts = new Array(cases.length);
  for (let i = 0; i < cases.length; i++) {
    const known = keys[i] === void 0 ? void 0 : reuse.verdicts.get(keys[i]);
    if (known) {
      verdicts[i] = known;
      STATS.replayed++;
      continue;
    }
    verdicts[i] = decideCase(spec, inputs, cases[i], i, reuse?.outcomes);
    if (keys[i] !== void 0) reuse.verdicts.set(keys[i], verdicts[i]);
  }
  return tally(spec, seed, cases, verdicts, maxCounterexamples);
}
function* differentialSteps(spec, inputs, seed, maxCounterexamples, options = {}) {
  const { cases, reuse } = prepare(spec, inputs, seed);
  const keys = memoKeys(spec, inputs, cases, reuse);
  const verdicts = new Array(cases.length);
  const todo = [];
  for (let i = 0; i < cases.length; i++) {
    const known = keys[i] === void 0 ? void 0 : reuse.verdicts.get(keys[i]);
    if (known) {
      verdicts[i] = known;
      STATS.replayed++;
    } else todo.push(i);
  }
  const batchKey = spec.decide && reuse && todo.length && todo.every((i) => keys[i] !== void 0) ? JSON.stringify([reuse.key, todo.map((i) => keys[i])]) : void 0;
  const pending = batchKey === void 0 ? void 0 : IN_FLIGHT.get(batchKey);
  const elsewhere = pending ?? (todo.length ? spec.decide?.(inputs, cases, todo) : void 0);
  let unavailable;
  if (elsewhere) {
    if (batchKey !== void 0 && !pending) IN_FLIGHT.set(batchKey, elsewhere);
    try {
      let decided;
      if (options.onUnavailable === "unknown")
        try {
          decided = yield* wait(elsewhere);
        } catch (error) {
          unavailable = error instanceof Error ? error.message : String(error);
        }
      else decided = yield* wait(elsewhere);
      if (decided) {
        if (decided.length !== todo.length)
          throw new Error(`${spec.id}: decide returned ${decided.length} of ${todo.length}`);
        todo.forEach((i, k) => verdicts[i] = decided[k]);
        if (pending) STATS.replayed += todo.length;
        else STATS.delegated += todo.length;
      }
    } finally {
      if (batchKey !== void 0 && IN_FLIGHT.get(batchKey) === elsewhere) IN_FLIGHT.delete(batchKey);
    }
  } else for (const i of todo) verdicts[i] = decideCase(spec, inputs, cases[i], i, reuse?.outcomes);
  if (unavailable === void 0) {
    for (const i of todo) if (keys[i] !== void 0) reuse.verdicts.set(keys[i], verdicts[i]);
  }
  return tally(spec, seed, cases, verdicts, maxCounterexamples, unavailable);
}
function differentialCheck(invariant, bind2, { claim: claim2 = invariant.id } = {}) {
  const spec = differentialSpec(invariant);
  const seed = spec.seed ?? 1, maxCx = spec.maxCounterexamples ?? 5;
  const evidence = (tally2) => fromDifferential(claim2, tally2);
  return Object.freeze({
    id: claim2,
    version: invariant.version,
    invariant,
    run(ctx) {
      const tally2 = drive(differentialSteps(spec, bind2(ctx), seed, maxCx, { onUnavailable: "unknown" }));
      return tally2 instanceof Promise ? tally2.then(evidence) : evidence(tally2);
    }
  });
}

// ../wesen/cw-r5/src/stdlib/graph/orders.ts
function depthFirst(graph) {
  const state = /* @__PURE__ */ new Map(), postorder = [], retreating = [], stack = [{ block: graph.entry, next: 0 }];
  state.set(graph.entry, "active");
  while (stack.length) {
    const top = stack[stack.length - 1], succ = graph.succ(top.block);
    if (top.next < succ.length) {
      const s = succ[top.next++], seen = state.get(s);
      if (seen === "active") retreating.push({ from: top.block, to: s });
      else if (!seen) {
        state.set(s, "active");
        stack.push({ block: s, next: 0 });
      }
    } else {
      state.set(top.block, "done");
      postorder.push(top.block);
      stack.pop();
    }
  }
  return { postorder, rpo: [...postorder].reverse(), retreating };
}

// ../wesen/cw-r5/src/stdlib/flow/solve.ts
var DataflowError = class extends Error {
  constructor(code, message) {
    super(`[${code}] ${message}`);
    this.code = code;
    this.name = "DataflowError";
  }
};
function depthFirst2(graph) {
  const order2 = depthFirst({ nodes: graph.blocks, entry: graph.entry, succ: (b) => graph.succ(b) });
  return { postorder: [...order2.postorder], loopHeads: new Set(order2.retreating.map((e) => e.to)) };
}
function solve(graph, options) {
  const { lattice: lattice2, direction: direction2 } = options;
  if (!graph.blocks.includes(graph.entry))
    throw new DataflowError("badGraph", `entry ${graph.entry} is not a block`);
  if (lattice2.infiniteHeight && !options.widen)
    throw new DataflowError(
      "noWidening",
      `the ${lattice2.name} lattice has infinite height; provide widen(previous, next, block)`
    );
  const { postorder, loopHeads } = depthFirst2(graph);
  const reachable = new Set(postorder);
  const order2 = direction2 === "forward" ? [...postorder].reverse() : postorder;
  const IN = /* @__PURE__ */ new Map(), OUT = /* @__PURE__ */ new Map(), visits = /* @__PURE__ */ new Map();
  for (const b of graph.blocks) {
    IN.set(b, lattice2.bottom());
    OUT.set(b, lattice2.bottom());
  }
  const boundary = options.boundary ?? lattice2.bottom();
  const max = options.maxIterations ?? 1e4;
  const widenAfter = options.widenAfter ?? 0;
  const forward = direction2 === "forward";
  const visit = (b) => {
    const n = (visits.get(b) ?? 0) + 1;
    visits.set(b, n);
    const sources = (forward ? graph.preds(b) : graph.succ(b)).filter((x) => reachable.has(x));
    let joined = forward ? b === graph.entry ? boundary : lattice2.bottom() : sources.length ? lattice2.bottom() : boundary;
    for (const s of sources) {
      const v = forward ? OUT.get(s) : IN.get(s);
      joined = lattice2.join(
        joined,
        options.edge ? forward ? options.edge(s, b, v) : options.edge(b, s, v) : v
      );
    }
    const before = forward ? IN.get(b) : OUT.get(b);
    if (loopHeads.has(b) && options.widen && n > widenAfter) joined = options.widen(before, joined, b);
    const inChanged = !lattice2.equal(before, joined);
    if (forward) IN.set(b, joined);
    else OUT.set(b, joined);
    const result = options.transfer(b, joined);
    const old = forward ? OUT.get(b) : IN.get(b);
    if (forward) OUT.set(b, result);
    else IN.set(b, result);
    const outChanged = !lattice2.equal(old, result);
    return { outChanged, anyChanged: inChanged || outChanged };
  };
  let iterations = 0, rounds = 0;
  if (options.strategy === "round-robin") {
    const maxRounds = options.maxRounds ?? 200;
    for (let changed = true; changed; ) {
      changed = false;
      if (++rounds > maxRounds)
        throw new DataflowError("noFixpoint", `no fixpoint after ${maxRounds} rounds`);
      for (const b of order2) {
        iterations++;
        if (visit(b).anyChanged) changed = true;
      }
    }
  } else {
    const position = new Map(order2.map((b, i) => [b, i]));
    const work = new Set(order2);
    while (work.size) {
      if (++iterations > max)
        throw new DataflowError("noFixpoint", `no fixpoint after ${max} block visits (${work.size} pending)`);
      let b = "";
      let best = Infinity;
      for (const x of work) {
        const p = position.get(x);
        if (p < best) {
          best = p;
          b = x;
        }
      }
      work.delete(b);
      if (visit(b).outChanged) {
        for (const t of forward ? graph.succ(b) : graph.preds(b)) if (reachable.has(t)) work.add(t);
      }
    }
  }
  return { in: IN, out: OUT, iterations, rounds, loopHeads: [...loopHeads].sort() };
}

// ../wesen/cw-r5/src/framework/dataflow/analysis.ts
var finiteJson = (value2, path = "$") => {
  if (value2 === null || typeof value2 === "string" || typeof value2 === "boolean") return;
  if (typeof value2 === "number") {
    if (!Number.isFinite(value2)) throw new Error(`Dataflow result ${path} is not finite`);
    return;
  }
  if (Array.isArray(value2)) return value2.forEach((v, i) => finiteJson(v, `${path}[${i}]`));
  if (typeof value2 === "object")
    return Object.entries(value2).forEach(([k, v]) => finiteJson(v, `${path}.${k}`));
  throw new Error(`Dataflow result ${path} is not JSON`);
};
var matches = (patterns, kind) => patterns.some((p) => p.endsWith("*") ? kind.startsWith(p.slice(0, -1)) : p === kind);
function readsTouched(reads, changes) {
  const touched = /* @__PURE__ */ new Set();
  for (const c of changes.entities) {
    for (const e of [c.before, c.after])
      if (e && matches(reads.entities, e.kind)) touched.add(`entity ${c.entity} (${e.kind})`);
  }
  for (const c of changes.relations) {
    for (const r of [c.before, c.after])
      if (r && matches(reads.relations, r.kind)) touched.add(`relation ${c.relation} (${r.kind})`);
  }
  return [...touched].sort();
}
function dataflow(spec) {
  const output = defineType({
    id: `${spec.id}.result`,
    version: spec.version,
    description: `Solved ${spec.direction} ${spec.lattice.name} facts of ${spec.id}`,
    validate(value2) {
      finiteJson(value2);
      const v = value2;
      if (!v || v.analysis !== spec.id || typeof v.regions !== "object")
        throw new Error(`Not a ${spec.id} result`);
    }
  });
  const solveRegion = (region) => {
    const solution = solve(region.graph, {
      direction: spec.direction,
      lattice: spec.lattice,
      boundary: spec.boundary?.(region, region.context),
      transfer: (b, v) => spec.transfer(b, v, region.context, region),
      widen: spec.widen,
      widenAfter: spec.widenAfter,
      edge: spec.edge && ((from, to, v) => spec.edge(from, to, v, region.context, region)),
      strategy: spec.strategy,
      maxIterations: spec.maxIterations
    });
    const enc = (m) => Object.fromEntries(
      [...m].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, spec.lattice.encode(v)])
    );
    return {
      in: enc(solution.in),
      out: enc(solution.out),
      iterations: solution.iterations,
      rounds: solution.rounds,
      loopHeads: solution.loopHeads
    };
  };
  const solveArtifact = (subject, params = null) => {
    const view = openIR(subject, spec.adapter);
    const regions = {};
    for (const region of spec.regions(view, params)) regions[region.id] = solveRegion(region);
    return immutable({ analysis: spec.id, direction: spec.direction, regions });
  };
  const definition = defineAnalysis({
    id: spec.id,
    version: spec.version,
    description: spec.description,
    input: spec.input,
    output,
    run: (_ctx, subject, params) => solveArtifact(subject, params),
    transfer: {
      id: `${spec.id}.unchanged-reads`,
      version: "1",
      verify(_ctx, { from, to }) {
        const changes = diff(openIR(from, spec.adapter), openIR(to, spec.adapter));
        const touched = readsTouched(spec.reads, changes);
        return touched.length ? {
          ok: false,
          reason: `the change touches what ${spec.id} reads`,
          evidence: { touched: touched.slice(0, 50) }
        } : {
          ok: true,
          reason: `no entity or relation that ${spec.id} reads changed`,
          evidence: {
            reads: spec.reads,
            changedEntities: changes.entities.length,
            changedRelations: changes.relations.length
          }
        };
      }
    }
  });
  return Object.assign(/* @__PURE__ */ Object.create(null), definition, {
    spec,
    solveArtifact,
    solveRegion,
    decode(result, region) {
      const r = result.regions[region];
      if (!r) throw new Error(`${spec.id} has no region ${region}`);
      const dec = (m) => new Map(Object.entries(m).map(([k, v]) => [k, spec.lattice.decode(v)]));
      return {
        in: dec(r.in),
        out: dec(r.out),
        iterations: r.iterations,
        rounds: r.rounds ?? 0,
        loopHeads: r.loopHeads
      };
    }
  });
}

// ../wesen/cw-r5/src/framework/dataflow/scoped.ts
var ScopedMap = class {
  map = /* @__PURE__ */ new Map();
  log = [];
  marks = [];
  get(key2) {
    return this.map.get(key2);
  }
  has(key2) {
    return this.map.has(key2);
  }
  set(key2, value2) {
    this.log.push({ key: key2, had: this.map.has(key2), old: this.map.get(key2) });
    this.map.set(key2, value2);
    return this;
  }
  /** Scopes currently open. */
  get depth() {
    return this.marks.length;
  }
  open() {
    this.marks.push(this.log.length);
  }
  close() {
    const mark = this.marks.pop();
    if (mark === void 0) throw new Error("ScopedMap.close without open");
    while (this.log.length > mark) {
      const e = this.log.pop();
      if (e.had) this.map.set(e.key, e.old);
      else this.map.delete(e.key);
    }
  }
};
function walkDominatorTree(root, children2, enter, scopes = []) {
  const frames = [{ node: root, exit: false }];
  while (frames.length) {
    const fr = frames.pop();
    if (fr.exit) {
      for (let i = scopes.length - 1; i >= 0; i--) scopes[i].close();
      continue;
    }
    for (const s of scopes) s.open();
    enter(fr.node);
    frames.push({ node: fr.node, exit: true });
    const kids = children2(fr.node);
    for (let i = kids.length - 1; i >= 0; i--) frames.push({ node: kids[i], exit: false });
  }
}

// ../wesen/cw-r5/src/framework/relation.ts
var exact = (observe, anchor = "input") => ({
  kind: "exact",
  observe,
  anchor
});
var within = (observe, bound) => ({
  kind: "within",
  observe,
  anchor: "origin",
  bound
});
function composeRelation(soFar, step2) {
  if (soFar.kind !== "exact" && soFar.kind !== "within") return void 0;
  if (step2.kind !== "exact" && step2.kind !== "within") return void 0;
  if (soFar.observe !== step2.observe) return void 0;
  if (step2.kind === "within") return step2;
  return soFar;
}
function relationOf(spelling, observe, bound = "declared by the step check") {
  return spelling === "exact" ? exact(observe, "input") : within(observe, bound);
}
function refines(r, s) {
  if (r.observe !== s.observe) return false;
  if (r.kind === "exact") return s.kind === "exact" || s.kind === "within";
  return r.kind === "within" && s.kind === "within" && r.bound === s.bound;
}
function productRelation(parts) {
  const [first] = parts;
  if (!first || parts.some((r) => r.kind !== "exact" && r.kind !== "within" || r.observe !== first.observe))
    return void 0;
  const bounds = new Set(parts.flatMap((r) => r.kind === "within" ? [r.bound] : []));
  if (bounds.size > 1) return void 0;
  if (bounds.size) return within(first.observe, [...bounds][0]);
  return exact(first.observe, parts.every((r) => r.anchor === first.anchor) ? first.anchor : "origin");
}

// ../wesen/cw-r5/src/framework/passes/transformation.ts
var isCross = (t) => t.category === "cross";
function claimOf(t, before, params) {
  if (!t.claims) return t.claimed;
  const claim2 = t.claims({ before, params });
  if (!claim2 || !refines(claim2, t.claimed))
    throw new PassError(
      "badResult",
      `Pass ${t.id} claims ${JSON.stringify(claim2)}, which does not refine its declared relation ${JSON.stringify(t.claimed)}`
    );
  return Object.freeze({ ...claim2 });
}
var spellingOf = (claim2) => claim2.kind === "exact" ? "exact" : "tolerance";
function transformation(spec) {
  if (!spec.id || !spec.version) throw new Error("A pass needs an id and a version");
  if (typeof spec.prepare !== "function") throw new Error(`Pass ${spec.id} needs prepare`);
  if (spec.eligible !== void 0 && typeof spec.eligible !== "function")
    throw new Error(`Pass ${spec.id}: eligible must be a function`);
  if (spec.claims !== void 0 && typeof spec.claims !== "function")
    throw new Error(`Pass ${spec.id}: claims must be a function`);
  const claim2 = spec.relation;
  if (claim2 !== "exact" && claim2 !== "tolerance" && claim2?.kind !== "exact" && claim2?.kind !== "within")
    throw new Error(`Pass ${spec.id} must declare its relation`);
  const relation = typeof claim2 === "string" ? claim2 : claim2.kind === "exact" ? "exact" : "tolerance";
  const claimed = (observe) => Object.freeze(typeof claim2 === "string" ? relationOf(claim2, observe) : { ...claim2 });
  if ("from" in spec || "to" in spec) {
    const cross = spec;
    if (!cross.from?.adapter || !cross.to?.adapter)
      throw new Error(`Pass ${spec.id} must declare from and to, each { ir, adapter }`);
    for (const k of ["ir", "adapter", "writes"])
      if (k in spec) throw new Error(`Pass ${spec.id}: a cross-IR transformation does not declare ${k}`);
    if (spec.obligations?.preserves)
      throw new Error(`Pass ${spec.id}: a cross-IR transformation cannot preserve an analysis`);
    return Object.freeze({
      ...cross,
      relation,
      claimed: claimed(cross.to.ir.id),
      needs: cross.needs ?? {},
      obligations: {
        requires: cross.obligations?.requires ?? [],
        ensures: cross.obligations?.ensures ?? []
      },
      category: "cross"
    });
  }
  spec = spec;
  if (!spec.writes || !Array.isArray(spec.writes.entities) || !Array.isArray(spec.writes.relations))
    throw new Error(`Pass ${spec.id} must declare writes { entities, relations }`);
  return Object.freeze({
    ...spec,
    relation,
    claimed: claimed(spec.ir.id),
    needs: spec.needs ?? {},
    obligations: {
      requires: spec.obligations?.requires ?? [],
      ensures: spec.obligations?.ensures ?? [],
      preserves: spec.obligations?.preserves ?? []
    },
    category: "pass"
  });
}
var isContract = (e) => e.category === "transformation";
function* prepareApplication(t, before, options, phase = {}) {
  const params = options.params, suppliedInputs = options.inputs ?? {}, inputs = phase.originInInputs ? { ...suppliedInputs, origin: options.origin } : suppliedInputs;
  const cross = isCross(t) ? t : void 0, same2 = isCross(t) ? void 0 : t;
  const pending = options.pending;
  const needs = Object.entries(t.needs ?? {}), ensures = [...phase.checks ?? t.obligations.ensures, ...options.ensures ?? []].map(
    (e) => isContract(e) || "run" in e ? e : functionCheck(e, t.version)
  ), preserves = same2?.obligations.preserves ?? [];
  const contracts = ensures.filter(isContract);
  if (contracts.length > 1)
    throw new PassError("badResult", `Pass ${t.id}: one application takes at most one contract`);
  if (pending && options.store)
    throw new PassError(
      "badResult",
      `Pass ${t.id}: a pending application publishes nothing; give it no store`
    );
  if (!options.manager && (needs.length || !pending && (preserves.length || contracts.length)))
    throw new PassError("badResult", `Pass ${t.id} needs an analysis manager`);
  const manager = options.manager;
  const adapter = cross ? cross.from.adapter : same2.adapter;
  const open = () => openIR(before, adapter, phase.fusedBase ? void 0 : options.store);
  const canDeferView = phase.deferView && before.kind === adapter.kind && before.schemaVersion === adapter.schemaVersion;
  let view = canDeferView ? void 0 : open();
  const getView = () => view ??= open();
  let generation = phase.fusedBase ? phase.fusedGeneration : options.store?.generation(before.id);
  const claim2 = t.claims ? phase.claimed ?? claimOf(t, before, params) : phase.claimed ?? t.claimed;
  const spelling = t.claims ? spellingOf(claim2) : t.relation;
  const base2 = { pass: { id: t.id, version: t.version }, before, relation: spelling };
  const obligations = [];
  const unchanged = () => {
    const evidence = declared(t.id, "holds", "unchanged");
    return {
      status: "unchanged",
      result: { ...base2, changed: false, artifact: before, edits: 0, preserved: [], obligations, evidence },
      evidence,
      obligations
    };
  };
  const facts = {}, records = {};
  for (const [name, def] of needs) {
    const record2 = yield* manager.analyseSteps(def, before);
    records[name] = record2;
    facts[name] = record2.value;
  }
  const ineligible = (check, id) => {
    const reason2 = `Pass ${t.id}: ${id ? `requires ${id}: ` : ""}${check.reason ?? "not applicable"}`;
    return {
      status: "ineligible",
      refused: id ? { phase: "requires", id } : { phase: "eligible", id: t.id },
      reason: reason2,
      evidence: declared(t.id, "unknown", reason2),
      obligations,
      error: new PassError("illegal", reason2, check.detail)
    };
  };
  const context = {
    before,
    get view() {
      return getView();
    },
    facts,
    params
  };
  for (const r of t.obligations.requires) {
    const check = evidenceOf(r.id, yield* wait(r.check({ ...context, inputs })));
    obligations.push({ phase: "requires", id: r.id, check });
    if (check.verdict !== "holds") return ineligible(check, r.id);
  }
  if (t.eligible) {
    const check = evidenceOf(t.id, t.eligible(context));
    if (check.verdict !== "holds") return ineligible(check);
  }
  let edit2;
  let after, changes, correspondence;
  let nativeResult;
  let crossResult;
  const materialize = () => crossResult ? crossResult.materialize() : after;
  const getCorrespondence = () => crossResult?.correspondence ?? nativeResult?.correspondence ?? correspondence;
  let edits, report, derivation;
  let head;
  const recordsOf = records;
  if (cross) {
    const out = yield* wait(
      cross.prepare({
        before,
        facts: context.facts,
        params,
        records: recordsOf,
        get view() {
          return getView();
        }
      })
    );
    crossResult = prepareCross(cross, getView, out, options.outputId ?? out?.outputId, !!phase.lazy);
    ({ after, edits, derivation } = crossResult);
    report = out.report;
    const store = options.store;
    if (store?.revisions(after.id).length) {
      head = store.head(after.id);
      generation = store.generation(after.id);
    }
  } else {
    let produced;
    let ran = false;
    try {
      produced = yield* wait(
        same2.prepare({
          ...context,
          records: recordsOf,
          get edit() {
            return edit2 ??= getView().beginEdit();
          }
        })
      );
      ran = true;
    } finally {
      if (!ran && edit2?.state === "open") edit2.rollback("pass threw");
    }
    if (produced && typeof produced === "object" && "native" in produced) {
      if (edit2?.state === "open") edit2.rollback("native result");
      nativeResult = prepareNative(same2, getView(), produced, options.outputId ?? before.id, !!phase.lazy);
      ({ after, changes, edits, derivation } = nativeResult);
      report = produced.report;
    } else {
      if (edit2 && edit2.state !== "open")
        throw new PassError("badResult", `Pass ${t.id} closed its edit itself`);
      if (!edit2 || edit2.operationCount === 0) {
        edit2?.rollback("no operations");
        return unchanged();
      }
      const prepared = edit2.prepare();
      after = prepared.artifact;
      changes = prepared.changes;
      correspondence = prepared.correspondence;
      edits = changes.operations.filter((o) => o.kind !== "correspond").length;
      edit2.rollback("the runner publishes revisions itself");
    }
  }
  if (same2 && changes) {
    if (after.revision === before.revision && !changes.entities.length && !changes.relations.length)
      return unchanged();
    enforceWrites(same2, changes);
    const base3 = phase.fusedBase ?? before;
    if (after.id === base3.id) head = base3;
  }
  after = after;
  edits = edits;
  const made = {
    ...base2,
    changed: true,
    artifact: after,
    ...changes ? { changes } : {},
    ...derivation ? { derivation } : {},
    edits
  };
  if (pending) {
    const owed = ensures.map((e) => declared(e.id, "unknown", `owed: ${pending.reason}`));
    ensures.forEach(
      (e, i) => obligations.push({
        phase: "ensures",
        id: e.id,
        check: owed[i]
      })
    );
    const evidence = owed.length ? all(t.id, ...owed) : declared(t.id, "unknown", `owed: ${pending.reason}`);
    return {
      status: "undecided",
      candidate: after,
      result: {
        ...made,
        get correspondence() {
          return getCorrespondence();
        },
        preserved: [],
        report,
        obligations,
        pending: pending.reason,
        evidence
      },
      evidence,
      obligations
    };
  }
  const app = {
    step: t.id,
    before,
    candidate: after,
    origin: options.origin ?? before,
    relation: claim2,
    spelling,
    get correspondence() {
      return getCorrespondence();
    },
    params,
    inputs,
    facts,
    ...options.manager ? { manager } : {},
    cross: !!cross,
    ports: (contract) => cross?.bind?.(ensuresContext(app)) ?? {
      inputs: {
        input: before,
        ...suppliedInputs,
        ...!contract || "origin" in contract.inputs ? { origin: app.origin } : {}
      },
      outputs: { output: after }
    },
    publication: new Publication()
  };
  const preserved = [];
  const parts = [];
  let published = false, claimsChecked = false, reason = `Pass ${t.id} was abandoned at an asynchronous step`;
  const refused = (error, failing, phase2, id) => {
    reason = `Pass ${t.id} rejected: ${error.message}`;
    const status = failing.verdict === "unknown" ? "undecided" : "rejected";
    return {
      status,
      candidate: after,
      evidence: all(t.id, ...parts),
      obligations,
      error,
      refused: { phase: phase2, id }
    };
  };
  function* discharge() {
    const { refusal } = yield* dischargeChecks(ensures, app, obligations, parts);
    if (refusal) return refused(refusal.error, refusal.evidence, "ensures", refusal.id);
    claimsChecked = true;
    for (const def of preserves) {
      if (!manager.hasAnalysis(def, before)) {
        if (!options.auditPreservation) continue;
        yield* manager.analyseSteps(def, before);
      }
      let transferred;
      try {
        transferred = yield* manager.preserveSteps(
          def,
          before,
          after,
          semanticCorrespondence(getCorrespondence())
        );
      } catch {
      }
      if (transferred) {
        const evidence2 = transferred.transfer?.evidence;
        preserved.push({ analysis: def.id, how: "transferred", evidence: evidence2 });
        parts.push(preservation(def.id, "holds", "transfer", evidence2));
        continue;
      }
      const old = yield* manager.analyseSteps(def, before), fresh = yield* manager.analyseSteps(def, after);
      if (canonical(old.value) !== canonical(fresh.value)) {
        const error = new PassError(
          "preserveViolated",
          `Pass ${t.id} claims to preserve ${def.id}, but it changed`,
          {
            analysis: def.id
          }
        );
        const failing = { ...preservation(def.id, "fails", "recompute"), reason: error.message };
        parts.push(failing);
        return refused(error, failing, "preserves", def.id);
      }
      preserved.push({ analysis: def.id, how: "confirmed-by-recompute", evidence: { equalValue: true } });
      parts.push(preservation(def.id, "holds", "recompute"));
    }
    const evidence = parts.length ? all(t.id, ...parts) : declared(t.id, "holds", "no obligation: the producer declares it");
    return {
      status: "accepted",
      result: {
        ...made,
        get correspondence() {
          return getCorrespondence();
        },
        preserved,
        report,
        obligations,
        evidence
      },
      evidence,
      obligations
    };
  }
  return {
    app,
    discharge,
    publish(publication = app.publication) {
      const artifact = materialize();
      if (phase.fusedBase) options.store?.retain(phase.fusedBase);
      publishAccepted(
        t,
        options.store,
        head,
        artifact,
        publication.size ? publication : void 0,
        generation
      );
      published = true;
      return artifact;
    },
    rejected(error) {
      reason = `Pass ${t.id} rejected: ${error.message}`;
    },
    close(publishedWithChain = false) {
      if (published || publishedWithChain) return;
      app.publication.rollback(reason);
      if (claimsChecked)
        for (const def of preserves)
          try {
            manager.invalidate(def, after, `Pass ${t.id} was not accepted`);
          } catch {
          }
    }
  };
}
function* dischargeChecks(ensures, app, obligations, parts) {
  const rejectedBy = (error) => {
    const rejected = new PassError(
      "contractRejected",
      `Pass ${app.step} output rejected: ${error.message}`,
      {
        cause: String(error)
      }
    );
    rejected.cause = error;
    return rejected;
  };
  for (const e of ensures) {
    let check;
    let error;
    if (isContract(e)) {
      let run2;
      try {
        run2 = yield* contractSteps(e, app);
      } catch (error2) {
        throw rejectedBy(error2);
      }
      check = run2.evidence;
      if (!run2.prepared) error = rejectedBy(run2.error);
    } else {
      check = yield* wait(e.run(app));
      if (check.verdict !== "holds")
        error = new PassError(
          "contractRejected",
          check.reason ?? "Candidate rejected",
          check.detail ?? check
        );
    }
    parts.push(check);
    obligations.push({ phase: "ensures", id: e.id, check });
    if (error) return { refusal: { id: e.id, evidence: check, error } };
  }
  return {};
}
function preservation(analysis, verdict, how, evidence) {
  return {
    claim: `preserves:${analysis}`,
    verdict,
    strength: how === "recompute" ? "proved" : strengthOfMethod(evidence?.method),
    method: how,
    premises: []
  };
}

// ../wesen/cw-r5/src/framework/passes/decision.ts
function conformance(claim2, answer) {
  if ("strength" in answer || answer.evidence?.method !== void 0)
    return answer;
  return { ...evidenceOf(claim2, answer), method: "conforms", strength: "proved" };
}
function decision(spec) {
  return transformation({
    id: spec.id,
    version: spec.version ?? "1",
    description: spec.description,
    ir: spec.ir,
    adapter: spec.adapter,
    writes: spec.writes,
    relation: "exact",
    eligible: ({ before, params }) => spec.eligible(before.value, params),
    prepare: ({ before, params }) => spec.prepare(before.value, params),
    obligations: {
      ensures: [
        {
          id: spec.conformsId ?? `${spec.id}.conforms`,
          check: ({ before, candidate, params }) => conformance(
            spec.conformsId ?? `${spec.id}.conforms`,
            spec.conforms(candidate.value, params, before.value)
          )
        }
      ]
    }
  });
}

// ../wesen/cw-r5/src/framework/passes/outcome.ts
function orThrow(o) {
  if ("result" in o) return o.result;
  throw o.error;
}

// ../wesen/cw-r5/src/framework/measure/observations.ts
function memoryStore() {
  const sessions = /* @__PURE__ */ new Map();
  return {
    session: (key2) => sessions.get(key2),
    save: (session) => {
      sessions.set(session.key, session);
    }
  };
}
function sessionKey(keys, context) {
  return sha256Parts([
    JSON.stringify([Array.from(new Set(keys)).sort(), context.workload, context.device, context.protocol])
  ]);
}

// ../wesen/cw-r5/src/framework/measure/cost.ts
function exactCost(id, version, unit, value2, options = {}) {
  return {
    id,
    version,
    unit,
    kind: "exact",
    ...options.provenance && { provenance: { ...options.provenance } },
    *observe(candidates) {
      const observations = [];
      for (const candidate of candidates)
        observations.push({
          key: candidate.contentHash,
          kind: "exact",
          values: [yield* wait(value2(candidate))],
          unit
        });
      return observations;
    }
  };
}
function sampledCost(spec) {
  const store = spec.store ?? memoryStore();
  return {
    id: spec.id,
    version: spec.version,
    unit: spec.unit,
    kind: "sampled",
    ...spec.provenance && { provenance: { ...spec.provenance } },
    *observe(candidates, n) {
      const keys = candidates.map(spec.key);
      const unique2 = /* @__PURE__ */ new Map();
      candidates.forEach((candidate, i) => {
        if (!unique2.has(keys[i])) unique2.set(keys[i], candidate);
      });
      const sorted = [...unique2.keys()].sort();
      const key2 = sessionKey(sorted, {
        workload: spec.workload,
        device: spec.device,
        protocol: spec.protocol
      });
      const previous = spec.fresh ? void 0 : store.session(key2);
      const observations = /* @__PURE__ */ Object.create(null);
      for (const k of sorted)
        observations[k] = previous?.observations[k] ?? {
          key: k,
          kind: "sampled",
          values: [],
          unit: spec.unit
        };
      const rounds = [...previous?.rounds ?? []];
      let state = (spec.seed ?? 0) >>> 0;
      const shuffle = () => {
        const order2 = [...sorted];
        for (let i = order2.length - 1; i > 0; i--) {
          state = Math.imul(state, 1664525) + 1013904223 >>> 0;
          const j = state % (i + 1);
          [order2[i], order2[j]] = [order2[j], order2[i]];
        }
        return order2;
      };
      for (let i = 0; i < rounds.length; i++) shuffle();
      while (sorted.some((k) => observations[k].values.length < n)) {
        const order2 = shuffle().filter((k) => observations[k].values.length < n);
        const samples = yield* spec.sample(
          order2.map((k) => unique2.get(k)),
          1
        );
        order2.forEach((k, i) => {
          observations[k] = { ...observations[k], values: [...observations[k].values, ...samples[i]] };
        });
        rounds.push(order2);
      }
      const session = {
        key: key2,
        started: previous?.started ?? (/* @__PURE__ */ new Date()).toISOString(),
        observations,
        rounds
      };
      if (!spec.fresh) store.save(session);
      return keys.map((k) => observations[k]);
    }
  };
}

// ../wesen/cw-r5/src/framework/strategy/validation.ts
var names = (v) => typeof v === "string" && v.trim().length > 0;
var record = (v) => !!v && typeof v === "object" && !Array.isArray(v);
var positiveInteger = (v) => Number.isSafeInteger(v) && v > 0;
var fields = {
  apply: ["algorithm", "args", "input"],
  sequence: ["steps"],
  fork: ["branches", "concurrency"],
  chooseBest: ["candidates", "objective", "constraints", "metrics", "args", "decisionAs"],
  repeatUntilStable: ["body", "maxIterations", "identity"],
  require: ["analysis", "as", "args", "input"],
  attempt: ["body", "fallback", "codes"]
};
var leafSchemas = /* @__PURE__ */ new Map();
function registerLeafSchema(kind, schema) {
  if (Object.hasOwn(fields, kind) || leafSchemas.has(kind))
    throw new Error(`Strategy kind ${kind} already registered`);
  leafSchemas.set(kind, { fields: [...schema.fields], validate: schema.validate });
}
function validate(value2, registry) {
  const issues = [];
  const issue = (path, code, message, nodeId) => issues.push({ path, code, message, ...nodeId ? { nodeId } : {} });
  try {
    canonical(value2);
  } catch (e) {
    issue("$", "non-json", e instanceof Error ? e.message : String(e));
    return { valid: false, issues };
  }
  const exact2 = (v, allowed, path) => {
    for (const k of Object.keys(v))
      if (!allowed.includes(k)) issue(`${path}.${k}`, "unknown-field", `Unexpected field ${k}`);
  };
  if (!record(value2)) {
    issue("$", "plan-shape", "Strategy plan must be a record");
    return { valid: false, issues };
  }
  exact2(value2, ["formatVersion", "id", "root", "description", "requirements"], "$");
  if (value2.formatVersion !== 1)
    issue("$.formatVersion", "format-version", "Expected Strategy IR formatVersion 1");
  if (!names(value2.id)) issue("$.id", "plan-id", "Plan id must be nonempty");
  if (value2.description !== void 0 && typeof value2.description !== "string")
    issue("$.description", "description", "Description must be text");
  const seen = /* @__PURE__ */ new Set();
  let count = 0;
  function alg(v, kind, path) {
    if (!record(v) || !names(v.id) || !names(v.version)) {
      issue(path, "algorithm-ref", "Expected a nonempty algorithm id and exact version");
      return;
    }
    exact2(v, ["id", "version"], path);
    if (registry)
      try {
        registry.get(v, kind);
      } catch (e) {
        issue(path, "algorithm-unavailable", e instanceof Error ? e.message : String(e));
      }
  }
  if (value2.requirements !== void 0) {
    if (!Array.isArray(value2.requirements))
      issue("$.requirements", "requirements", "Requirements must be an array of exact algorithm references");
    else {
      const seenRequirements = /* @__PURE__ */ new Set();
      value2.requirements.forEach((r, i) => {
        const path = `$.requirements[${i}]`;
        alg(r, void 0, path);
        const key2 = canonical(r);
        if (seenRequirements.has(key2))
          issue(path, "duplicate-requirement", "Duplicate algorithm requirement");
        seenRequirements.add(key2);
      });
    }
  }
  function template(v, path, bindings, inIteration, depth = 0) {
    if (depth > 128) {
      issue(path, "template-depth", "Template exceeds depth 128");
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => template(x, `${path}[${i}]`, bindings, inIteration, depth + 1));
      return;
    }
    if (!record(v)) return;
    if (Object.hasOwn(v, "$literal")) {
      exact2(v, ["$literal"], path);
      return;
    }
    if (Object.hasOwn(v, "$ref")) {
      exact2(v, ["$ref", "path", "name"], path);
      if (!["input", "current", "binding", "iteration"].includes(v.$ref))
        issue(path, "reference-source", "Unknown reference source");
      if (v.$ref === "binding") {
        if (!names(v.name)) issue(path, "binding-name", "Binding reference needs a name");
        else if (!bindings.has(v.name))
          issue(path, "unbound-reference", `Binding ${v.name} is not available in this lexical scope`);
      } else if (v.name !== void 0) issue(path, "reference-name", "Only binding references accept name");
      if (v.$ref === "iteration" && !inIteration)
        issue(path, "unbound-reference", "iteration is only available in repeat bodies");
      if (v.path !== void 0) {
        if (!Array.isArray(v.path) || v.path.some((k) => !(typeof k === "string" || Number.isSafeInteger(k) && k >= 0)))
          issue(
            path,
            "reference-path",
            "Reference path must contain string keys or nonnegative integer indices"
          );
        else if (v.path.some((k) => ["__proto__", "prototype", "constructor"].includes(String(k))))
          issue(path, "unsafe-path", "Prototype path segments are forbidden");
      }
      return;
    }
    for (const [k, x] of Object.entries(v)) template(x, `${path}.${k}`, bindings, inIteration, depth + 1);
  }
  function node(v, path, bindings, inIteration, depth) {
    if (++count > 1e4) {
      if (count === 10001) issue(path, "node-budget", "Plan exceeds 10000 static nodes");
      return;
    }
    if (depth > 128) {
      issue(path, "node-depth", "Plan exceeds depth 128");
      return;
    }
    if (!record(v)) {
      issue(path, "node-shape", "Strategy node must be a record");
      return;
    }
    if (!names(v.id)) issue(`${path}.id`, "node-id", "Node id must be nonempty");
    else if (seen.has(v.id)) issue(`${path}.id`, "duplicate-id", `Duplicate strategy node id ${v.id}`, v.id);
    else seen.add(v.id);
    const kind = v.kind;
    const leaf = typeof kind === "string" ? leafSchemas.get(kind) : void 0;
    if (typeof kind !== "string" || !Object.hasOwn(fields, kind) && !leaf) {
      issue(`${path}.kind`, "node-kind", "Unknown strategy node kind");
      return;
    }
    exact2(v, ["id", "kind", "bind", "label", ...leaf?.fields ?? fields[kind]], path);
    if (v.bind !== void 0 && !names(v.bind))
      issue(`${path}.bind`, "binding-name", "bind must be nonempty");
    if (v.label !== void 0 && typeof v.label !== "string")
      issue(`${path}.label`, "label", "label must be text");
    if (!leaf) {
      for (const f of ["args", "input"])
        if (v[f] !== void 0) template(v[f], `${path}.${f}`, bindings, inIteration);
      if (v.concurrency !== void 0 && !positiveInteger(v.concurrency))
        issue(`${path}.concurrency`, "concurrency", "Concurrency must be a positive integer");
    }
    const child = (x, slot, ctx = inIteration) => node(x, `${path}.${slot}`, new Set(bindings), ctx, depth + 1);
    switch (kind) {
      default:
        leaf?.validate(v, path, {
          algorithm: alg,
          issue,
          template: (entry, p) => template(entry, p, bindings, inIteration)
        });
        break;
      case "apply":
        alg(v.algorithm, "transform", `${path}.algorithm`);
        break;
      case "sequence":
        if (!Array.isArray(v.steps)) issue(`${path}.steps`, "steps", "Sequence steps must be an array");
        else {
          const local = new Set(bindings);
          v.steps.forEach((x, i) => node(x, `${path}.steps[${i}]`, local, inIteration, depth + 1));
        }
        break;
      case "fork":
        if (!Array.isArray(v.branches) || !v.branches.length)
          issue(`${path}.branches`, "branches", "Fork needs at least one named branch");
        else {
          const branchNames = /* @__PURE__ */ new Set();
          v.branches.forEach((b, i) => {
            const p = `${path}.branches[${i}]`;
            if (!record(b)) {
              issue(p, "branch-shape", "Branch must be a record");
              return;
            }
            exact2(b, ["name", "strategy"], p);
            if (!names(b.name) || branchNames.has(b.name))
              issue(p, "branch-name", "Branch names must be nonempty and unique");
            else branchNames.add(b.name);
            child(b.strategy, `branches[${i}].strategy`);
          });
        }
        break;
      case "chooseBest":
        child(v.candidates, "candidates");
        if (!record(v.objective) || !names(v.objective.metric) || !["min", "max"].includes(v.objective.direction))
          issue(`${path}.objective`, "objective", "Objective needs metric and min/max direction");
        else exact2(v.objective, ["metric", "direction"], `${path}.objective`);
        if (!Array.isArray(v.constraints))
          issue(`${path}.constraints`, "constraints", "Constraints must be an array");
        else
          v.constraints.forEach((c, i) => {
            const p = `${path}.constraints[${i}]`;
            if (!record(c) || !names(c.metric) || !["<=", ">=", "<", ">", "=="].includes(c.op) || typeof c.value !== "number" || !Number.isFinite(c.value))
              issue(p, "constraint", "Invalid numeric metric constraint");
            else exact2(c, ["metric", "op", "value"], p);
          });
        if (v.metrics !== void 0) alg(v.metrics, "metrics", `${path}.metrics`);
        if (v.decisionAs !== void 0) {
          if (!names(v.decisionAs))
            issue(`${path}.decisionAs`, "binding-name", "decisionAs must be nonempty");
          else {
            if (v.decisionAs === v.bind)
              issue(
                `${path}.decisionAs`,
                "binding-conflict",
                "decisionAs and bind must name distinct bindings"
              );
            bindings.add(v.decisionAs);
          }
        }
        break;
      case "repeatUntilStable":
        if (!positiveInteger(v.maxIterations))
          issue(`${path}.maxIterations`, "iteration-bound", "maxIterations must be a positive integer");
        if (v.identity !== void 0) alg(v.identity, "analysis", `${path}.identity`);
        child(v.body, "body", true);
        break;
      case "require":
        alg(v.analysis, "analysis", `${path}.analysis`);
        if (!names(v.as)) issue(`${path}.as`, "binding-name", "require needs an analysis binding name");
        else bindings.add(v.as);
        break;
      case "attempt":
        if (v.codes !== void 0 && (!Array.isArray(v.codes) || v.codes.some((x) => !names(x)) || new Set(v.codes).size !== v.codes.length))
          issue(`${path}.codes`, "rejection-codes", "Recovery codes must be unique nonempty strings");
        child(v.body, "body");
        child(v.fallback, "fallback");
        break;
    }
    if (names(v.bind)) bindings.add(v.bind);
  }
  node(value2.root, "$.root", /* @__PURE__ */ new Set(), false, 0);
  return { valid: issues.length === 0, issues };
}
var PlanValidationError = class extends Error {
  issues;
  constructor(issues) {
    super(issues.map((i) => `${i.path}: ${i.message}`).join("\n"));
    this.name = "PlanValidationError";
    this.issues = issues;
  }
};
function assertValid(value2, registry) {
  const result = validate(value2, registry);
  if (!result.valid) throw new PlanValidationError(result.issues);
}

// ../wesen/cw-r5/src/framework/strategy/builders.ts
var algorithm = (id, version = "1") => immutable({ id, version });
var identityAlgorithm = {
  id: "strategy.identity",
  version: "1",
  kind: "transform",
  description: "the input unchanged",
  run: (_ctx, input) => input
};
var ref3 = (source, path = [], name) => immutable({ $ref: source, ...path.length ? { path } : {}, ...name !== void 0 ? { name } : {} });
var binding = (name, path = []) => ref3("binding", path, name);
var literal = (value2) => immutable({ $literal: value2 });
function plan(id, root, description, requirements) {
  const p = {
    formatVersion: 1,
    id,
    root,
    ...description === void 0 ? {} : { description },
    ...requirements === void 0 ? {} : { requirements }
  };
  assertValid(p);
  return immutable(p);
}
var apply = (id, algorithm2, options = {}) => immutable({ id, kind: "apply", algorithm: algorithm2, ...options });
var sequence = (id, ...steps) => immutable({ id, kind: "sequence", steps });
var fork = (id, branches, options = {}) => immutable({ id, kind: "fork", branches, ...options });
var chooseBest = (id, candidates, objective, options = {}) => immutable({ id, kind: "chooseBest", candidates, objective, constraints: [], ...options });
var repeatUntilStable = (id, body, options) => immutable({ id, kind: "repeatUntilStable", body, ...options });
var require2 = (id, analysis, as, options = {}) => immutable({ id, kind: "require", analysis, as, ...options });
var attempt = (id, body, fallback, options = {}) => immutable({ id, kind: "attempt", body, fallback, ...options });

// ../wesen/cw-r5/src/stdlib/num/median.ts
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[Math.floor((sorted.length - 1) / 2)];
  const high = sorted[Math.floor(sorted.length / 2)];
  return low + (high - low) / 2;
}

// ../wesen/cw-r5/src/framework/check/compare.ts
function middle(sorted) {
  return [sorted[Math.floor((sorted.length - 1) / 2)], sorted[Math.floor(sorted.length / 2)]];
}
function mannWhitneyCounts(a, b) {
  let less = 0;
  let greater = 0;
  let ties = 0;
  for (const x of a) {
    for (const y of b) {
      if (x < y) less++;
      else if (x > y) greater++;
      else ties++;
    }
  }
  return { less, greater, ties };
}
var EXACT_LIMIT = 30;
var distributions = /* @__PURE__ */ new Map();
function uCounts(n, m) {
  if (n > m) return uCounts(m, n);
  if (n === 0) return [1n];
  const key2 = n * (EXACT_LIMIT + 1) + m;
  const cached = distributions.get(key2);
  if (cached) return cached;
  const counts = Array(n * m + 1).fill(0n);
  uCounts(n - 1, m).forEach((count, u) => counts[u + m] += count);
  uCounts(n, m - 1).forEach((count, u) => counts[u] += count);
  distributions.set(key2, counts);
  return counts;
}
function exactRank(n, m, tail) {
  const counts = uCounts(n, m);
  const total = Number(counts.reduce((sum, count) => sum + count, 0n));
  let cumulative = 0n;
  let k = 0;
  for (const count of counts) {
    if (Number(cumulative + count) / total > tail) break;
    cumulative += count;
    k++;
  }
  return { k, confidence: 1 - 2 * Number(cumulative) / total };
}
function tieTerm(a, b) {
  const sizes = /* @__PURE__ */ new Map();
  for (const values of [a, b]) {
    for (const value2 of values) sizes.set(value2, (sizes.get(value2) ?? 0) + 1);
  }
  let term = 0;
  for (const size of sizes.values()) term += size ** 3 - size;
  return term;
}
function normalTail(z) {
  const t = 1 / (1 + 0.2316419 * z);
  const density = Math.exp(-(z ** 2) / 2) / Math.sqrt(2 * Math.PI);
  return density * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
}
function normalRank(n, m, ties, tail) {
  const total = n + m;
  const center = n * m / 2;
  const sd = Math.sqrt(n * m / 12 * (total + 1 - ties / (total * (total - 1))));
  const probability = (k2) => {
    if (k2 === 0) return 0;
    const distance = center - k2 + 0.5;
    if (distance === 0) return 0.5;
    return sd === 0 ? 0 : normalTail(distance / sd);
  };
  let k = 0;
  let end = Math.floor(center + 0.5);
  while (k < end) {
    const next = Math.ceil((k + end) / 2);
    if (probability(next) <= tail) k = next;
    else end = next - 1;
  }
  return { k, confidence: 1 - 2 * probability(k) };
}
function hodgesLehmann(a, b, confidence) {
  const shifts = [];
  for (const x of a) {
    const logX = Math.log(x);
    for (const y of b) shifts.push({ ratio: y / x, log: Math.log(y) - logX });
  }
  shifts.sort((a2, b2) => a2.ratio === b2.ratio ? a2.log - b2.log : a2.ratio - b2.ratio);
  const [low, high] = middle(shifts);
  const estimate = low.ratio === high.ratio ? low.ratio : Math.exp((low.log + high.log) / 2);
  const tail = (1 - confidence) / 2;
  const ties = tieTerm(a, b);
  const rank2 = a.length <= EXACT_LIMIT && b.length <= EXACT_LIMIT && ties === 0 ? exactRank(a.length, b.length, tail) : normalRank(a.length, b.length, ties, tail);
  return {
    estimate,
    lower: rank2.k === 0 ? 0 : shifts[rank2.k - 1].ratio,
    upper: rank2.k === 0 ? Infinity : shifts[shifts.length - rank2.k].ratio,
    confidence: rank2.confidence
  };
}
function pairEvidence(a, b, speedup, margin, counts) {
  return {
    claim: `faster:${a.key}:${b.key}`,
    counts,
    detail: {
      n: [a.values.length, b.values.length],
      median: [median(a.values), median(b.values)],
      speedup,
      margin,
      keys: [a.key, b.key]
    }
  };
}
function point(estimate) {
  return { estimate, lower: estimate, upper: estimate, confidence: 1 };
}
function compareSampled(a, b, options) {
  const { margin, confidence, premises = [] } = options;
  const sameObservation = a.key === b.key;
  const speedup = sameObservation ? point(1) : hodgesLehmann(a.values, b.values, confidence);
  const { less, greater, ties } = mannWhitneyCounts(a.values, b.values);
  const threshold = 1 + margin;
  const reaches = (ratio) => ratio > 1 && ratio >= threshold;
  const verdict = reaches(speedup.lower) ? "holds" : reaches(speedup.upper) ? "unknown" : "fails";
  return {
    ...pairEvidence(a, b, speedup, margin, { unit: "pair", holds: less, fails: greater, unknown: ties }),
    verdict,
    strength: "sampled",
    method: "hodges-lehmann/moses",
    premises,
    ...verdict === "unknown" ? { reason: `Speedup interval [${speedup.lower}, ${speedup.upper}] spans margin ${margin}` } : {}
  };
}
function compareExact(a, b, options = {}) {
  const { margin = 0, premises = ["deterministic cost model for the supplied values"] } = options;
  const x = a.values[0];
  const y = b.values[0];
  const speedup = point(x === y ? 1 : y / x);
  return {
    ...pairEvidence(a, b, speedup, margin, {
      unit: "pair",
      holds: Number(x < y),
      fails: Number(x > y),
      unknown: Number(x === y)
    }),
    verdict: x * (1 + margin) < y ? "holds" : "fails",
    strength: "proved",
    method: "exact",
    premises
  };
}

// ../wesen/cw-r5/src/framework/strategy/choose.ts
function decide(cost, observations, options = {}) {
  const premises = [`cost ${cost.id}@${cost.version}`];
  if (cost.kind === "exact") {
    const margin = options.margin ?? 0;
    let winner = 0;
    const comparisons = [];
    for (let i = 1; i < observations.length; i++) {
      const evidence2 = compareExact(observations[i], observations[0], { margin, premises });
      comparisons.push(evidence2);
      if (evidence2.verdict === "holds" && observations[i].values[0] < observations[winner].values[0])
        winner = i;
    }
    return { winner, comparisons, decided: true };
  }
  const medians = observations.map((o) => median(o.values));
  let challenger = 1;
  for (let i = 2; i < medians.length; i++) if (medians[i] < medians[challenger]) challenger = i;
  const evidence = compareSampled(observations[challenger], observations[0], {
    margin: options.margin ?? 0.02,
    confidence: 1 - (options.alpha ?? 0.05) / (options.looks ?? defaultLooks).length,
    premises
  });
  return {
    winner: evidence.verdict === "holds" ? challenger : 0,
    comparisons: [evidence],
    decided: evidence.verdict !== "unknown"
  };
}
var defaultLooks = [5, 10, 15];
function replayChoice(record2) {
  if (!record2.looks) return { chosen: record2.chosen, comparisons: [] };
  const accepted = record2.alternatives.filter((a) => a.observation);
  const options = record2.options ?? {};
  const comparisons = [];
  let winner = 0;
  for (let i = 0; i < record2.looks; i++) {
    const n = record2.cost.kind === "exact" ? 1 : (options.looks ?? defaultLooks)[i];
    const observations = i < record2.looks - 1 && record2.earlierLooks ? record2.earlierLooks[i] : accepted.map((a) => ({ ...a.observation, values: a.observation.values.slice(0, n) }));
    const look = decide(record2.cost, observations, options);
    comparisons.push(...look.comparisons);
    winner = look.winner;
  }
  return { chosen: accepted[winner].name, comparisons };
}
function* rank(cost, candidates, options) {
  if (cost.kind === "exact") {
    const unique2 = /* @__PURE__ */ new Map();
    const keys = candidates.map((a) => JSON.stringify([a.id, a.revision]));
    keys.forEach((key2, i) => unique2.set(key2, candidates[i]));
    const values = yield* cost.observe([...unique2.values()], 1);
    const byRevision = new Map([...unique2.keys()].map((key2, i) => [key2, values[i]]));
    const observations = keys.map((key2) => byRevision.get(key2));
    const { winner, comparisons: comparisons2 } = decide(cost, observations, options);
    return { winner, observations, comparisons: comparisons2, looks: 1 };
  }
  const comparisons = [];
  const sizes = options.looks ?? defaultLooks;
  const history = [];
  for (const [i, n] of sizes.entries()) {
    const batch = yield* cost.observe(candidates, n);
    const observations = batch.map((o) => ({ ...o, values: o.values.slice(0, n) }));
    const look = decide(cost, observations, options);
    comparisons.push(...look.comparisons);
    if (look.decided || i + 1 === sizes.length) {
      const replaced = history.some(
        (prior) => prior.some(
          (o, j) => o.key !== observations[j].key || o.values.some((value2, k) => value2 !== observations[j].values[k])
        )
      );
      return {
        winner: look.winner,
        observations,
        comparisons,
        looks: i + 1,
        ...replaced && { earlierLooks: history }
      };
    }
    history.push(observations);
  }
  throw new Error("A sampled choice needs at least one look");
}

// ../wesen/cw-r5/src/framework/strategy/chain.ts
function eachPart(parts, term) {
  return { kind: "parts", parts, term: asTerm(term) };
}
function choose(id, alternatives, cost, options = {}) {
  if (Array.isArray(alternatives)) namesOf(id, alternatives);
  return { kind: "choose", id, alternatives, cost, options };
}
function namesOf(id, alternatives) {
  const names2 = alternatives.map((a) => a.name);
  if (!names2.length || names2.includes("") || new Set(names2).size !== names2.length)
    throw new Error(`choose ${id} needs alternatives with distinct, nonempty names`);
  return alternatives;
}
function bind(decider, t, options = {}) {
  if (typeof t === "function") return { kind: "bind", decider, body: t };
  return { ...step(t, options), decider };
}
function step(t, options = {}) {
  const { observe, ...rest } = options;
  const relation = options.relation === void 0 ? observe === void 0 ? t.claimed : { ...t.claimed, observe } : options.relation;
  if (relation?.kind !== "exact" && relation?.kind !== "within")
    throw new Error(`Pass ${t.id} must declare its relation`);
  const claims = options.relation === void 0 && t.claims ? (input, params) => {
    const claim2 = claimOf(t, input, params);
    return observe === void 0 ? claim2 : { ...claim2, observe };
  } : void 0;
  return {
    ...rest,
    kind: "step",
    id: t.id,
    transformation: t,
    relation,
    ...claims && { claims }
  };
}
var asTerm = (x) => "kind" in x ? x : step(x);
function seq(...terms) {
  return { kind: "seq", terms: terms.map(asTerm), spanning: [] };
}
function attemptStep(t, {
  tolerate = ["ineligible"],
  refusedBy
} = {}) {
  return { kind: "attempt", term: "kind" in t ? t : step(t), tolerate, refusedBy };
}
function spanning(term, ...checks) {
  return { ...term, spanning: [...term.spanning, ...checks] };
}
var ref4 = (a) => ({ artifact: a.id, revision: a.revision });
var flatten = (term) => term.kind === "seq" ? term.terms.flatMap(flatten) : [term];
function certificate(fields2, chain) {
  let composed;
  return {
    ...fields2,
    chain,
    get correspondence() {
      return composed ??= chain.length ? chain.slice(1).reduce((a, b) => composeCorrespondence(a, b, { maxPairs: 1e7 }), chain[0]) : void 0;
    }
  };
}
function lazyChain(readers2) {
  const chain = new Array(readers2.length);
  readers2.forEach((get, i) => Object.defineProperty(chain, i, { get, enumerable: true }));
  return Object.freeze(chain);
}
var same = (x, y) => x.artifact === y.artifact && x.revision === y.revision;
var partsOf = (e) => e.claim === "chain" && e.method === "all" && e.parts ? e.parts : [e];
function composeCertificate(a, b) {
  if (!same(a.result ?? a.input, b.input)) return void 0;
  if (b.relation?.kind === "within" && !same(a.origin, b.origin)) return void 0;
  return certificate(
    {
      ...(a.choices || b.choices) && { choices: [...a.choices ?? [], ...b.choices ?? []] },
      origin: a.origin,
      input: a.input,
      ...a.result && b.result ? { result: b.result } : {},
      relation: !a.chain.length ? b.relation : !b.chain.length ? a.relation : a.relation && b.relation && composeRelation(a.relation, b.relation),
      evidence: !a.steps.length ? b.evidence : !b.steps.length ? a.evidence : all("chain", ...partsOf(a.evidence), ...partsOf(b.evidence)),
      steps: [...a.steps, ...b.steps]
    },
    lazyChain(
      [a.chain, b.chain].flatMap((chain) => Array.from({ length: chain.length }, (_, i) => () => chain[i]))
    )
  );
}
function identityCertificate(artifact, {
  origin = artifact,
  choices
} = {}) {
  return certificate(
    {
      ...choices && { choices: [...choices] },
      origin: ref4(origin),
      input: ref4(artifact),
      result: ref4(artifact),
      relation: void 0,
      evidence: all("chain"),
      steps: []
    },
    []
  );
}
var Branch = class extends Publication {
  phases = [];
  publications = /* @__PURE__ */ new Set();
  firstRelation;
  track(phase) {
    this.phases.push(phase);
  }
  take(phase) {
    this.track(phase);
    this.takePublication(phase.app.publication);
  }
  takePublication(publication) {
    if (this.publications.has(publication)) return;
    this.publications.add(publication);
    for (const record2 of publication.prepared) this.hold(record2);
  }
  adopt(other) {
    this.firstRelation ??= other.firstRelation;
    this.phases.push(...other.phases);
    for (const publication of other.publications) this.takePublication(publication);
  }
  crossedInto(id) {
    return this.phases.some(({ app }) => app.cross && app.candidate.id === id);
  }
  rollback(reason) {
    for (const publication of this.publications) publication.rollback(reason);
    for (const phase of this.phases) phase.close();
    this.phases.length = 0;
  }
};
function* decideOn(decider, input, manager) {
  const needs = Object.entries(decider.needs ?? {});
  if (needs.length && !manager)
    throw new PassError("badResult", `Decider ${decider.id} needs an analysis manager`);
  const analyses = {};
  for (const [name, def] of needs) analyses[name] = (yield* manager.analyseSteps(def, input)).value;
  const value2 = immutable(yield* wait(decider.decide(input, analyses)));
  return { by: `${decider.id}@${decider.version}`, params: fingerprint(value2), value: value2 };
}
function* runChoice(term, input, ctx, base2, generation) {
  const { cost, alternatives } = term;
  if (ctx.sync && cost.kind === "sampled" && !ctx.pending)
    throw new Error(`Sampled cost ${cost.id} requires the asynchronous driver`);
  if (cost.kind === "sampled" && !ctx.pending) yield* wait(Promise.resolve());
  const proposer = "alternatives" in alternatives ? alternatives : void 0;
  const proposed = namesOf(
    term.id,
    "alternatives" in alternatives ? alternatives.alternatives(input) : alternatives
  );
  const branches = [];
  const outcomes = [];
  const accepted = [];
  const usable = [];
  let owed = false;
  const heads = /* @__PURE__ */ new Map();
  let kept;
  const timings = /* @__PURE__ */ new Map();
  try {
    for (const alternative of proposed) {
      const branch2 = new Branch();
      branches.push(branch2);
      const outcome2 = yield* runChain(alternative.term, input, {
        ...ctx,
        store: void 0,
        branch: branch2,
        onStep: ctx.onStep && ((report, ms) => {
          timings.set(report, ms);
        })
      });
      const index2 = outcomes.length;
      outcomes.push(outcome2);
      if ("result" in outcome2) {
        usable.push(index2);
        owed ||= outcome2.status === "undecided";
      }
      if (outcome2.status === "accepted" || outcome2.status === "unchanged") {
        const artifact = outcome2.result.artifact;
        accepted.push({ index: index2, artifact });
        if (ctx.store && artifact.id !== base2.id && !heads.has(artifact.id)) {
          heads.set(
            artifact.id,
            ctx.store.revisions(artifact.id).length ? { base: ctx.store.head(artifact.id), generation: ctx.store.generation(artifact.id) } : void 0
          );
        }
      }
    }
    const pending = ctx.pending !== void 0 || owed;
    const ranked = !pending && accepted.length > 1 ? yield* rank(
      cost,
      accepted.map((a) => a.artifact),
      term.options
    ) : void 0;
    const index = (pending ? usable[0] : accepted[ranked?.winner ?? 0]?.index) ?? 0;
    const winner = outcomes[index];
    const observations = new Map(accepted.map((a, i) => [a.index, ranked?.observations[i]]));
    const record2 = {
      id: term.id,
      cost: { id: cost.id, version: cost.version, kind: cost.kind, unit: cost.unit },
      ...cost.provenance && { provenance: { ...cost.provenance } },
      ...Object.keys(term.options).length && {
        options: { ...term.options, ...term.options.looks && { looks: [...term.options.looks] } }
      },
      ...proposer && { proposer: `${proposer.id}@${proposer.version}` },
      incumbent: proposed[accepted[0]?.index ?? usable[0] ?? 0].name,
      chosen: proposed[index].name,
      reason: !usable.length ? "none-accepted" : pending ? "pending" : !ranked ? "only-one-accepted" : ranked.winner ? "faster" : "incumbent-not-beaten",
      ...ranked?.earlierLooks && { earlierLooks: ranked.earlierLooks },
      comparisons: ranked?.comparisons ?? [],
      looks: ranked?.looks ?? 0,
      alternatives: outcomes.map((outcome2, i) => {
        const alt = proposed[i];
        const cert2 = outcome2.certificate;
        const observation = observations.get(i);
        const refusal = outcome2.refused;
        const evidence = refusal && outcome2.obligations.findLast((o) => o.id === refusal.id && o.phase === refusal.phase)?.check;
        return {
          name: alt.name,
          status: outcome2.status,
          relation: cert2.chain.length ? cert2.relation : branches[i].firstRelation,
          ...cert2.result && { result: cert2.result },
          ...outcome2.status !== "accepted" && outcome2.status !== "unchanged" && {
            refusal: "error" in outcome2 ? outcome2.error.message : outcome2.result.pending,
            ...refusal && { refused: refusal },
            evidence: evidence ?? outcome2.evidence
          },
          ...observation && { observation }
        };
      })
    };
    const cert = winner.certificate;
    const outcome = {
      ...winner,
      certificate: certificate(
        {
          input: cert.input,
          origin: cert.origin,
          relation: cert.relation,
          evidence: cert.evidence,
          steps: cert.steps,
          choices: [...cert.choices ?? [], record2],
          ...cert.result && { result: cert.result }
        },
        cert.chain
      )
    };
    if (winner.status === "accepted" || winner.status === "unchanged") kept = branches[index];
    const branch = kept ?? new Branch();
    branch.firstRelation = branches[index].firstRelation;
    return {
      outcome,
      timings,
      branch,
      publish(records, artifact) {
        if (ctx.branch) ctx.branch.adopt(records);
        else if ("result" in winner && winner.result.changed) {
          const next = artifact ?? winner.result.artifact;
          const head = next.id === base2.id ? { base: base2, generation } : next.id === input.id || branch.crossedInto(next.id) ? heads.get(next.id) : void 0;
          ctx.store?.retain(base2);
          publishAccepted(term, ctx.store, head?.base, next, records, head?.generation);
        } else records.commit();
      }
    };
  } finally {
    for (const branch of branches) if (branch !== kept) branch.rollback("Alternative was not selected");
  }
}
function* runParts(term, input, origin, ctx) {
  const { parts } = term;
  if (ctx.mode === "fused") throw new PassError("badResult", `eachPart ${parts.id} runs stepwise only`);
  if (ctx.store) throw new PassError("badResult", `eachPart ${parts.id} publishes nothing to a store`);
  const pieces = parts.split(input);
  const names2 = pieces.map((p) => p.name);
  if (names2.includes("") || new Set(names2).size !== names2.length)
    throw new PassError("badResult", `eachPart ${parts.id} needs parts with distinct, nonempty names`);
  const origins = new Map(
    (same(ref4(origin), ref4(input)) ? pieces : parts.split(origin)).map((p) => [p.name, p.artifact])
  );
  const branch = new Branch();
  const runs = [];
  let refusal;
  for (const piece of pieces) {
    const partOrigin = origins.get(piece.name);
    if (!partOrigin)
      throw new PassError("badResult", `eachPart ${parts.id}: the origin has no part ${piece.name}`);
    const sub = new Branch();
    let outcome2;
    try {
      outcome2 = yield* runChain(term.term, piece.artifact, {
        ...ctx,
        origin: partOrigin,
        branch: sub,
        onStep: void 0
      });
    } catch (error) {
      sub.rollback(String(error));
      branch.rollback(String(error));
      throw error;
    }
    runs.push({ name: piece.name, outcome: outcome2 });
    if (!("result" in outcome2)) {
      sub.rollback(`Part ${piece.name} was refused`);
      refusal = outcome2;
      break;
    }
    branch.adopt(sub);
  }
  const each = runs.map(({ name, outcome: outcome2 }) => ({ ...outcome2.certificate.evidence, claim: name }));
  const count = (v) => each.filter((e) => e.verdict === v).length;
  const evidence = {
    ...all(parts.id, ...each),
    method: "by-part",
    premises: [
      .../* @__PURE__ */ new Set([
        ...each.flatMap((e) => e.premises),
        `${parts.id}@${parts.version}: the observation of the whole is the product of its parts' observations`
      ])
    ],
    counts: { unit: "part", holds: count("holds"), fails: count("fails"), unknown: count("unknown") }
  };
  const choices = runs.flatMap(
    ({ name, outcome: outcome2 }) => (outcome2.certificate.choices ?? []).map((c) => ({ ...c, part: c.part ? `${name}/${c.part}` : name }))
  );
  const partReports = runs.map(({ name, outcome: outcome2 }) => ({ name, certificate: outcome2.certificate }));
  if (refusal) {
    branch.rollback(`Part of ${parts.id} was refused`);
    const { certificate: _certificate, ...refused } = refusal;
    const outcome2 = { ...refused, evidence };
    return {
      outcome: outcome2,
      choices,
      branch,
      report: { id: parts.id, status: outcome2.status, evidence, outcome: outcome2, parts: partReports }
    };
  }
  const results = runs.map(({ name, outcome: outcome2 }) => ({
    name,
    artifact: outcome2.result.artifact
  }));
  const changed = runs.some((r) => "result" in r.outcome && r.outcome.result.changed);
  const assembled = changed ? parts.assemble(input, results) : input;
  const relations = runs.flatMap(
    ({ outcome: outcome2 }) => outcome2.certificate.chain.length ? [outcome2.certificate.relation] : []
  );
  const relation = relations.every((r) => r !== void 0) ? productRelation(relations) : void 0;
  const owed = runs.map((r) => "result" in r.outcome ? r.outcome.result.pending : void 0).find(Boolean);
  let correspondence;
  const result = {
    pass: { id: parts.id, version: parts.version },
    before: input,
    artifact: assembled,
    changed,
    relation: relation?.kind === "within" ? "tolerance" : "exact",
    edits: runs.reduce((n, r) => n + ("result" in r.outcome ? r.outcome.result.edits : 0), 0),
    preserved: [],
    obligations: [],
    evidence,
    // The union of the parts' composed correspondences; an unchanged part corresponds to itself.
    get correspondence() {
      return correspondence ??= (() => {
        const sources = /* @__PURE__ */ new Set(), targets = /* @__PURE__ */ new Set(), entries = [];
        runs.forEach(({ outcome: outcome2 }, i) => {
          const c = outcome2.certificate.correspondence;
          if (c) {
            c.sourceEntities.forEach((id) => sources.add(id));
            c.targetEntities.forEach((id) => targets.add(id));
            entries.push(...c.entries);
          } else
            for (const { id } of project(parts.adapter, results[i].artifact.value).entities) {
              sources.add(id);
              targets.add(id);
            }
        });
        return makeCorrespondence(ref4(input), ref4(assembled), [...sources], [...targets], entries);
      })();
    },
    ...owed !== void 0 ? { pending: owed } : {}
  };
  const outcome = owed !== void 0 ? { status: "undecided", candidate: assembled, result, obligations: [], evidence } : { status: changed ? "accepted" : "unchanged", result, obligations: [], evidence };
  return {
    outcome,
    choices,
    branch,
    report: {
      id: parts.id,
      status: outcome.status,
      evidence,
      outcome,
      parts: partReports,
      get correspondence() {
        return changed ? result.correspondence : void 0;
      }
    }
  };
}
var stepOf = (term) => term.kind === "attempt" ? term.term : term;
function decidedStep(term, value2, input) {
  const s = term.body(value2, input);
  if (s?.kind !== "step" || s.decider)
    throw new PassError(
      "badResult",
      `Decider ${term.decider.id}: a decided step's body must return a step without a decider`
    );
  return s;
}
function* runChain(term, input, ctx) {
  const origin = ctx.origin ?? input;
  const inputs = { ...ctx.inputs, origin };
  const fused = ctx.mode === "fused";
  if (ctx.pending && ctx.store)
    throw new PassError("badResult", "A pending chain publishes nothing; give it no store");
  const store = ctx.store;
  const generation = fused && store?.revisions(input.id).length ? store.generation(input.id) : void 0;
  const standaloneChoice = term.kind === "choose";
  const items = flatten(term);
  const reports = [];
  const elapsed = [];
  const obligationsByPosition = [];
  const choices = [];
  const kept = [];
  const parts = [];
  const spans = term.kind === "seq" ? term.spanning : [];
  const spanObligations = [];
  const held = new Branch();
  const spanPublication = new Publication();
  const deferred = [];
  let discharged = 0;
  const prepared = [];
  let publishChoice;
  let directChoice;
  let firstRelation;
  let relation;
  let current = input;
  let owes;
  let spanningEvidence;
  let lastPrepared;
  let published = false;
  const check = function* (item) {
    const { term: term2, step: step2, phase, position } = item;
    const outcome = "status" in phase ? phase : yield* phase.discharge();
    obligationsByPosition[position] = outcome.obligations;
    reports[position] = {
      ...item.decided && { decided: item.decided },
      id: step2.id,
      status: outcome.status,
      evidence: outcome.evidence,
      outcome,
      get correspondence() {
        if (!("status" in phase)) return phase.app.correspondence;
        return "result" in phase ? phase.result.correspondence : void 0;
      }
    };
    if ("result" in outcome) {
      if (outcome.result.changed) {
        relation = kept.length ? relation && composeRelation(relation, step2.relation) : step2.relation;
        kept.push(outcome.result);
        parts.push(outcome.evidence);
        current = outcome.result.artifact;
        owes = outcome.result.pending ?? owes;
        if (outcome.status === "undecided" && !ctx.pending) return outcome;
      }
      return;
    }
    if (term2.kind === "attempt" && term2.tolerate.includes(outcome.status) && (!fused || outcome.status === "ineligible") && (!term2.refusedBy || outcome.refused && term2.refusedBy.includes(outcome.refused.phase)))
      return;
    return outcome;
  };
  const discharge = function* () {
    while (discharged < deferred.length) {
      const item = deferred[discharged++];
      const start = ctx.onStep ? performance.now() : 0;
      const failure = yield* check(item);
      if (ctx.onStep) elapsed[item.position] += performance.now() - start;
      if (failure) return failure;
      if (!("status" in item.phase)) {
        lastPrepared = item.phase;
        if (item.phase.app.cross || item.phase.app.before.id !== item.phase.app.candidate.id)
          publishChoice = void 0;
        held.takePublication(item.phase.app.publication);
      }
    }
  };
  const finish = (failure) => {
    if (directChoice) return directChoice;
    const steps = reports.filter((s) => s !== void 0);
    const obligations = [...obligationsByPosition.flat(), ...spanObligations];
    const composed = relation;
    const alternatives = spanningEvidence && composed && (composed.anchor === "input" || same(ref4(origin), ref4(input))) && spans.every(
      ({ establishes: r }) => r?.kind === composed.kind && r.observe === composed.observe && r.anchor === composed.anchor && (r.kind !== "within" || composed.kind === "within" && r.bound === composed.bound)
    ) ? either("chain", all("steps", ...parts), spanningEvidence) : void 0;
    const lastPart = spanningEvidence ?? (failure && !("result" in failure) ? failure.evidence : void 0);
    const tail = lastPart && failure && "certificate" in failure ? partsOf(lastPart) : lastPart ? [lastPart] : [];
    const evidence = !failure && alternatives || all("chain", ...parts, ...tail);
    const cert = certificate(
      {
        ...choices.length > 0 && { choices },
        origin: ref4(origin),
        input: ref4(input),
        ...!failure || "result" in failure ? { result: ref4(current) } : {},
        relation,
        evidence: alternatives ?? evidence,
        steps
      },
      lazyChain(kept.map((r) => () => r.correspondence))
    );
    if (term.kind === "step" || term.kind === "bind") return { ...steps[0].outcome, certificate: cert };
    if (failure && !("result" in failure)) return { ...failure, obligations, evidence, certificate: cert };
    const last = kept.at(-1);
    const single = kept.length === 1 ? last : void 0;
    const result = {
      ...single?.changes ? { changes: single.changes } : {},
      ...single?.derivation ? { derivation: single.derivation } : {},
      ...single && "report" in single ? { report: single.report } : {},
      pass: single?.pass ?? { id: "chain", version: "1" },
      before: input,
      artifact: current,
      changed: kept.length > 0,
      relation: relation?.kind === "within" ? "tolerance" : last?.relation ?? "exact",
      edits: kept.reduce((n, r) => n + r.edits, 0),
      preserved: kept.flatMap((r) => r.preserved),
      get correspondence() {
        return cert.correspondence;
      },
      obligations,
      evidence,
      ...owes !== void 0 ? { pending: owes } : {}
    };
    return owes !== void 0 ? { status: "undecided", candidate: current, result, obligations, evidence, certificate: cert } : { status: last ? "accepted" : "unchanged", result, obligations, evidence, certificate: cert };
  };
  try {
    for (const itemTerm of items) {
      if (itemTerm.kind === "choose") {
        if (fused) {
          const failure3 = yield* discharge();
          if (failure3) return finish(failure3);
        }
        const choiceInput = current;
        const base2 = fused ? input : choiceInput;
        const gen = fused ? generation : store?.revisions(base2.id).length ? store.generation(base2.id) : void 0;
        const { outcome, branch, publish, timings } = yield* runChoice(
          itemTerm,
          current,
          { ...ctx, origin },
          base2,
          gen ?? 0
        );
        const cert = outcome.certificate;
        firstRelation ??= branch.firstRelation;
        const next = "result" in outcome ? outcome.result.artifact : void 0;
        choices.push(...cert.choices);
        const position = reports.length;
        if (standaloneChoice) directChoice = outcome;
        if (cert.steps.length) obligationsByPosition[position] = outcome.obligations;
        cert.steps.forEach((report, i) => {
          reports.push(report);
          if (ctx.onStep && fused) elapsed[position + i] = timings.get(report);
        });
        if (cert.chain.length) {
          relation = kept.length ? relation && cert.relation && composeRelation(relation, cert.relation) : cert.relation;
          for (const s of cert.steps)
            if ("result" in s.outcome && s.outcome.result.changed) kept.push(s.outcome.result);
          if ("result" in outcome) {
            parts.push(...partsOf(cert.evidence));
            current = outcome.result.artifact;
            owes = outcome.result.pending ?? owes;
          }
          lastPrepared = void 0;
          if (!publishChoice || next?.id !== choiceInput.id) publishChoice = publish;
        }
        if (fused) {
          held.adopt(branch);
        } else {
          if (outcome.status === "accepted" || outcome.status === "unchanged") {
            try {
              publish(branch);
            } catch (error) {
              branch.rollback(String(error));
              throw error;
            }
          }
          for (const report of cert.steps) ctx.onStep?.(report, timings.get(report));
        }
        if (!("result" in outcome) || outcome.status === "undecided" && !ctx.pending)
          return finish(outcome);
        continue;
      }
      if (itemTerm.kind === "parts") {
        const start2 = ctx.onStep ? performance.now() : 0;
        const done = yield* runParts(itemTerm, current, origin, ctx);
        const { outcome, report } = done;
        choices.push(...done.choices);
        const position = reports.length;
        reports.push(report);
        obligationsByPosition[position] = outcome.obligations;
        const claimed = report.parts.flatMap(
          (p) => p.certificate.chain.length ? [p.certificate.relation] : []
        );
        const partsRelation = claimed.every((r) => r !== void 0) ? productRelation(claimed) : void 0;
        firstRelation ??= partsRelation;
        if ("result" in outcome && outcome.result.changed) {
          relation = kept.length ? relation && partsRelation && composeRelation(relation, partsRelation) : partsRelation;
          kept.push(outcome.result);
          parts.push(outcome.evidence);
          current = outcome.result.artifact;
          owes = outcome.result.pending ?? owes;
        }
        if ("result" in outcome && (outcome.status !== "undecided" || ctx.pending)) {
          if (ctx.branch) ctx.branch.adopt(done.branch);
          else done.branch.commit();
        }
        ctx.onStep?.(report, performance.now() - start2);
        if (!("result" in outcome) || outcome.status === "undecided" && !ctx.pending)
          return finish(outcome);
        continue;
      }
      const start = ctx.onStep ? performance.now() : 0;
      const decider = itemTerm.kind === "bind" ? itemTerm.decider : stepOf(itemTerm).decider ?? void 0;
      const decided = decider && (yield* decideOn(decider, current, ctx.manager));
      const term2 = itemTerm.kind === "bind" ? decidedStep(itemTerm, decided.value, current) : itemTerm;
      const declared2 = stepOf(term2);
      const params = declared2.decider ? decided.value : declared2.params ?? ctx.params;
      const step2 = declared2.claims ? { ...declared2, relation: declared2.claims(current, params) } : declared2;
      firstRelation ??= step2.relation;
      const pending = ctx.pending ?? (step2.external && ctx.owed !== void 0 ? { reason: ctx.owed } : void 0);
      const phase = yield* prepareApplication(
        step2.transformation,
        current,
        {
          origin,
          inputs: ctx.inputs,
          manager: ctx.manager,
          params,
          outputId: step2.outputId,
          ensures: step2.also,
          store: pending ? void 0 : store,
          pending,
          auditPreservation: ctx.auditPreservation
        },
        {
          claimed: step2.relation,
          checks: step2.obligations,
          fusedBase: fused ? input : void 0,
          fusedGeneration: generation,
          lazy: fused,
          deferView: fused || store === void 0
        }
      );
      const item = { term: term2, step: step2, phase, decided, position: reports.length };
      reports.push(void 0);
      if (fused && (!("status" in phase) || "result" in phase && phase.result.changed)) {
        if (ctx.onStep) elapsed[item.position] = performance.now() - start;
        deferred.push(item);
        if (!("status" in phase)) prepared.push(phase);
        current = "status" in phase ? phase.result.artifact : phase.app.candidate;
        continue;
      }
      let failure2;
      try {
        failure2 = yield* check(item);
        if (!("status" in phase) && reports[item.position]?.status === "accepted") {
          if (ctx.branch) ctx.branch.take(phase);
          else phase.publish();
        }
      } catch (error) {
        if (!("status" in phase)) phase.rejected(error);
        throw error;
      } finally {
        if (!("status" in phase)) phase.close(!!ctx.branch && reports[item.position]?.status === "accepted");
      }
      if (ctx.onStep) {
        const ms = performance.now() - start;
        if (fused) elapsed[item.position] = ms;
        else ctx.onStep(reports[item.position], ms);
      }
      if (failure2) return finish(failure2);
    }
    const failure = yield* discharge();
    if (failure) return finish(failure);
    if (spans.length && kept.length && owes === void 0) {
      const cert = certificate(
        { origin: ref4(origin), input: ref4(input), relation, evidence: all("chain", ...parts), steps: [] },
        lazyChain(kept.map((r) => () => r.correspondence))
      );
      const app = {
        step: "spanning",
        before: input,
        candidate: current,
        origin,
        relation: relation ?? firstRelation,
        spelling: relation?.kind === "within" ? "tolerance" : "exact",
        get correspondence() {
          return cert.correspondence;
        },
        params: ctx.params,
        inputs,
        facts: {},
        manager: ctx.manager,
        cross: input.id !== current.id,
        ports: () => ({ inputs: { input, origin }, outputs: { output: current } }),
        publication: spanPublication,
        chain: cert.chain
      };
      const spanParts = [];
      const { refusal } = yield* dischargeChecks(spans, app, spanObligations, spanParts);
      spanningEvidence = all("spanning", ...spanParts);
      if (refusal)
        return finish({
          status: spanningEvidence.verdict === "fails" ? "rejected" : "undecided",
          evidence: spanningEvidence,
          candidate: current,
          obligations: spanObligations,
          error: refusal.error,
          refused: { phase: "ensures", id: refusal.id }
        });
      held.takePublication(spanPublication);
    }
    if (ctx.branch && owes === void 0) {
      if (fused) {
        for (const phase of prepared) ctx.branch.track(phase);
        ctx.branch.adopt(held);
      } else ctx.branch.takePublication(spanPublication);
    } else if (fused && owes === void 0) {
      if (publishChoice) publishChoice(held, current);
      else if (lastPrepared) current = lastPrepared.publish(held);
    } else if (!fused) spanPublication.commit();
    published = owes === void 0;
    return finish();
  } catch (error) {
    for (const phase of prepared) phase.rejected(error);
    throw error;
  } finally {
    if (ctx.branch) ctx.branch.firstRelation = firstRelation;
    for (const phase of prepared) phase.close(published);
    if (!published && fused) held.rollback("Chain was not published");
    if (!published) spanPublication.rollback("Chain was not published");
    if (fused && ctx.onStep)
      reports.forEach((report, i) => {
        if (report) ctx.onStep(report, elapsed[i]);
      });
  }
}
function* runSteps(term, input, ctx = {}) {
  return yield* runChain(asTerm(term), input, ctx);
}
function run(term, input, ctx = {}) {
  return driveAsync(runSteps(term, input, ctx));
}
function runSync(term, input, ctx = {}) {
  const normalized = asTerm(term);
  return driveSync(
    runChain(normalized, input, { ...ctx, sync: true }),
    normalized.kind === "step" ? `Pass ${normalized.id}` : "run"
  );
}
function* applySteps(t, before, {
  params,
  ensures,
  outputId,
  manager,
  store,
  origin,
  inputs,
  pending,
  auditPreservation
} = {}) {
  if (pending && store)
    throw new PassError(
      "badResult",
      `Pass ${t.id}: a pending application publishes nothing; give it no store`
    );
  const { certificate: certificate2, ...outcome } = yield* runSteps(step(t, { params, also: ensures, outputId }), before, {
    manager,
    store,
    origin,
    inputs,
    pending,
    auditPreservation,
    // The chain falls back to run params for a nullish step parameter. Preserve explicit null here.
    params
  });
  return outcome;
}
async function applyTransformation(t, before, options) {
  return orThrow(await driveAsync(applySteps(t, before, options)));
}
function applyTransformationSync(t, before, options) {
  return orThrow(driveSync(applySteps(t, before, options), `Pass ${t.id}`));
}

// ../wesen/cw-r5/src/framework/strategy/editing.ts
function childNodes(node) {
  switch (node.kind) {
    case "sequence":
      return node.steps.map((node2, i) => ({ node: node2, slot: `steps[${i}]` }));
    case "fork":
      return node.branches.map((b, i) => ({ node: b.strategy, slot: `branches[${i}].strategy` }));
    case "chooseBest":
      return [{ node: node.candidates, slot: "candidates" }];
    case "repeatUntilStable":
      return [{ node: node.body, slot: "body" }];
    case "attempt":
      return [
        { node: node.body, slot: "body" },
        { node: node.fallback, slot: "fallback" }
      ];
    default:
      return [];
  }
}
function walk2(plan2, visitor) {
  assertValid(plan2);
  const visits = [];
  function visit(node, parent, path, depth, slot) {
    const entry = { node, ...parent ? { parent } : {}, path, depth, ...slot ? { slot } : {} };
    visits.push(entry);
    visitor?.(node, entry);
    for (const c of childNodes(node)) visit(c.node, node, `${path}.${c.slot}`, depth + 1, c.slot);
  }
  visit(plan2.root, void 0, "$.root", 0);
  return visits;
}
function find(plan2, query) {
  return walk2(plan2).find((v) => typeof query === "string" ? v.node.id === query : query(v.node, v))?.node;
}
function mapChildren(n, fn) {
  switch (n.kind) {
    case "sequence":
      return { ...n, steps: n.steps.map(fn) };
    case "fork":
      return { ...n, branches: n.branches.map((b) => ({ ...b, strategy: fn(b.strategy) })) };
    case "chooseBest":
      return { ...n, candidates: fn(n.candidates) };
    case "repeatUntilStable":
      return { ...n, body: fn(n.body) };
    case "attempt":
      return { ...n, body: fn(n.body), fallback: fn(n.fallback) };
    default:
      return n;
  }
}
function edit(plan2, id, operation) {
  assertValid(plan2);
  let matches2 = 0;
  function rewrite(n) {
    if (n.id === id) {
      matches2++;
      return operation(n);
    }
    return mapChildren(n, rewrite);
  }
  const next = { ...plan2, root: rewrite(plan2.root) };
  if (matches2 !== 1) throw new Error(`Strategy node ${id} was not found`);
  assertValid(next);
  return immutable(next);
}
function insert(plan2, id, addition, before) {
  const location = walk2(plan2).find((v) => v.node.id === id);
  if (!location) throw new Error(`Strategy node ${id} was not found`);
  if (location.parent?.kind === "sequence")
    return edit(plan2, location.parent.id, (n) => {
      if (n.kind !== "sequence") throw new Error("Expected sequence");
      return {
        ...n,
        steps: n.steps.flatMap((s) => s.id === id ? before ? [addition, s] : [s, addition] : [s])
      };
    });
  const ids = new Set(walk2(plan2).map((v) => v.node.id));
  let wrapper = `${id}:sequence`;
  let suffix = 1;
  while (ids.has(wrapper) || wrapper === addition.id) wrapper = `${id}:sequence:${suffix++}`;
  return edit(plan2, id, (n) => ({
    id: wrapper,
    kind: "sequence",
    steps: before ? [addition, n] : [n, addition]
  }));
}
var insertAfter = (plan2, id, node) => insert(plan2, id, node, false);
function localFields(node) {
  const copy = { ...node };
  switch (node.kind) {
    case "sequence":
      copy.steps = node.steps.map((n) => n.id);
      break;
    case "fork":
      copy.branches = node.branches.map((b) => ({ name: b.name, id: b.strategy.id }));
      break;
    case "chooseBest":
      copy.candidates = node.candidates.id;
      break;
    case "repeatUntilStable":
      copy.body = node.body.id;
      break;
    case "attempt":
      copy.body = node.body.id;
      copy.fallback = node.fallback.id;
      break;
  }
  return copy;
}
function diff2(before, after) {
  const a = new Map(walk2(before).map((v) => [v.node.id, v])), b = new Map(walk2(after).map((v) => [v.node.id, v]));
  const changes = [];
  for (const [id, v] of a) if (!b.has(id)) changes.push({ type: "removed", nodeId: id, before: v.node });
  for (const [id, v] of b) {
    const old = a.get(id);
    if (!old) {
      changes.push({ type: "added", nodeId: id, after: v.node });
      continue;
    }
    const x = localFields(old.node), y = localFields(v.node);
    if (canonical(x) !== canonical(y)) changes.push({ type: "changed", nodeId: id, before: x, after: y });
    if (old.parent?.id !== v.parent?.id || old.slot !== v.slot)
      changes.push({
        type: "moved",
        nodeId: id,
        before: { parent: old.parent?.id ?? null, slot: old.slot ?? null },
        after: { parent: v.parent?.id ?? null, slot: v.slot ?? null }
      });
  }
  if (before.id !== after.id || before.description !== after.description || canonical(before.requirements ?? []) !== canonical(after.requirements ?? []))
    changes.unshift({
      type: "changed",
      nodeId: "$plan",
      before: {
        id: before.id,
        description: before.description ?? null,
        requirements: before.requirements ?? []
      },
      after: { id: after.id, description: after.description ?? null, requirements: after.requirements ?? [] }
    });
  return immutable(changes);
}

// ../wesen/cw-r5/src/framework/strategy/registry.ts
var AlgorithmRegistry = class _AlgorithmRegistry {
  algorithms = /* @__PURE__ */ new Map();
  register(algorithm2) {
    if (!algorithm2 || typeof algorithm2.id !== "string" || !algorithm2.id.trim() || typeof algorithm2.version !== "string" || !algorithm2.version.trim() || typeof algorithm2.description !== "string" || typeof algorithm2.run !== "function")
      throw new Error("An algorithm needs text id, version, description and a run function");
    if (!["transform", "analysis", "predicate", "selector", "invariant", "metrics"].includes(algorithm2.kind))
      throw new Error(`Invalid algorithm kind ${algorithm2.kind}`);
    const key2 = this.key(algorithm2);
    if (this.algorithms.has(key2))
      throw new Error(`Algorithm ${algorithm2.id}@${algorithm2.version} is already registered`);
    this.algorithms.set(key2, Object.freeze({ ...algorithm2 }));
    return this;
  }
  get(ref5, kind) {
    const found = this.algorithms.get(this.key(ref5));
    if (!found) throw new Error(`Algorithm ${ref5.id}@${ref5.version} is not registered`);
    if (kind && found.kind !== kind)
      throw new Error(`Algorithm ${ref5.id}@${ref5.version} is ${found.kind}, expected ${kind}`);
    return found;
  }
  has(ref5, kind) {
    try {
      this.get(ref5, kind);
      return true;
    } catch {
      return false;
    }
  }
  list() {
    return [...this.algorithms.values()].map(({ id, version, kind, description }) => ({ id, version, kind, description })).sort(
      (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : a.version < b.version ? -1 : a.version > b.version ? 1 : 0
    );
  }
  snapshot() {
    const copy = new _AlgorithmRegistry();
    for (const algorithm2 of this.algorithms.values()) copy.register(algorithm2);
    return copy;
  }
  key(ref5) {
    return JSON.stringify([ref5.id, ref5.version]);
  }
};

// ../wesen/cw-r5/src/framework/strategy/interpreter.ts
var StrategyRejected = class extends Error {
  constructor(code, message, evidence) {
    super(message);
    this.code = code;
    this.name = "StrategyRejected";
    if (typeof code !== "string" || !code.trim()) throw new Error("Rejection code must be nonempty");
    if (evidence !== void 0) this.evidence = immutable(evidence);
  }
  evidence;
};
var StrategyCancelled = class extends Error {
  code = "cancelled";
  constructor(message = "Strategy execution was cancelled") {
    super(message);
    this.name = "StrategyCancelled";
  }
};
var StrategyFault = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "StrategyFault";
  }
};
var StrategyExecutionError = class extends Error {
  constructor(execution) {
    super(execution.error?.message ?? `Strategy ${execution.status}`);
    this.execution = execution;
    this.name = "StrategyExecutionError";
  }
};
function copyFrame(frame) {
  return { ...frame, bindings: new Map(frame.bindings) };
}
function errorInfo(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  return {
    code: error instanceof StrategyRejected || error instanceof StrategyFault || error instanceof StrategyCancelled ? error.code : "algorithm-error",
    message: e.message,
    ...error instanceof StrategyRejected && error.evidence !== void 0 ? { evidence: immutable(error.evidence) } : {}
  };
}
function statusFor(error) {
  return error instanceof StrategyRejected ? "rejected" : error instanceof StrategyCancelled ? "cancelled" : "failed";
}
function isRecord(value2) {
  return value2 !== null && typeof value2 === "object" && !Array.isArray(value2);
}
function semanticIdentity(value2) {
  if (isRecord(value2) && typeof value2.id === "string" && typeof value2.revision === "string" && typeof value2.kind === "string" && typeof value2.schemaVersion === "string" && Object.hasOwn(value2, "value"))
    return { kind: value2.kind, schemaVersion: value2.schemaVersion, revision: value2.revision };
  return value2;
}
var executionCounter = 0;
function satisfies(value2, c) {
  switch (c.op) {
    case "<=":
      return value2 <= c.value;
    case ">=":
      return value2 >= c.value;
    case "<":
      return value2 < c.value;
    case ">":
      return value2 > c.value;
    case "==":
      return value2 === c.value;
  }
}
var handlers = {
  *apply(node, { current, evaluate, call }) {
    return yield* call(node.algorithm, "transform", evaluate(node.input, current), evaluate(node.args, {}));
  },
  *sequence(node, { current, frame, sub, skip }) {
    const local = copyFrame(frame);
    let value2 = current;
    for (let i = 0; i < node.steps.length; i++) {
      try {
        value2 = yield* sub(node.steps[i], `steps[${i}]`, value2, local);
      } catch (error) {
        for (let j = i + 1; j < node.steps.length; j++)
          skip(node.steps[j], `steps[${j}]`, local, "Earlier sequence step did not succeed");
        throw error;
      }
    }
    return value2;
  },
  *fork(node, { current, frame, maxConcurrency, evidence, sub, skip, group }) {
    const candidates = yield* group(
      node.branches,
      node.concurrency ?? maxConcurrency,
      function* (branch, i) {
        try {
          return {
            name: branch.name,
            status: "succeeded",
            value: yield* sub(branch.strategy, `branches[${i}]`, current, {
              ...copyFrame(frame),
              branch: branch.name
            })
          };
        } catch (error) {
          if (error instanceof StrategyRejected)
            return {
              name: branch.name,
              status: "rejected",
              rejection: errorInfo(error)
            };
          throw error;
        }
      },
      (branch, i) => skip(
        branch.strategy,
        `branches[${i}]`,
        { ...frame, branch: branch.name },
        "Fork stopped after a fatal failure"
      )
    );
    const value2 = {
      kind: "strategy.candidates",
      candidates
    };
    evidence(
      "candidates",
      candidates.map((c) => {
        const v = c;
        return { name: v.name, status: v.status, ...v.rejection ? { rejection: v.rejection } : {} };
      })
    );
    return value2;
  },
  *chooseBest(node, { frame, evaluate, call, evidence, sub }) {
    const pool = yield* sub(node.candidates, "candidates");
    if (!isRecord(pool) || pool.kind !== "strategy.candidates" || !Array.isArray(pool.candidates))
      throw new StrategyFault("candidate-set", "chooseBest requires a strategy.candidates value");
    const names2 = /* @__PURE__ */ new Set();
    const evaluated = [];
    for (const raw of pool.candidates) {
      if (!isRecord(raw) || typeof raw.name !== "string" || !raw.name || names2.has(raw.name) || !["succeeded", "rejected"].includes(String(raw.status)))
        throw new StrategyFault(
          "candidate-shape",
          "Candidate names must be unique and candidate status valid"
        );
      names2.add(raw.name);
      const candidate = raw;
      if (candidate.status === "rejected") {
        if (!candidate.rejection || typeof candidate.rejection.code !== "string" || typeof candidate.rejection.message !== "string")
          throw new StrategyFault("candidate-rejection", "Rejected candidates need rejection evidence");
        evaluated.push({
          name: candidate.name,
          status: "rejected",
          reason: `${candidate.rejection.code}: ${candidate.rejection.message}`,
          rejection: candidate.rejection
        });
        continue;
      }
      if (!Object.hasOwn(candidate, "value"))
        throw new StrategyFault("candidate-value", `Candidate ${candidate.name} is missing its value`);
      const metricData = node.metrics ? yield* call(node.metrics, "metrics", candidate.value, evaluate(node.args, {}, candidate.value)) : isRecord(candidate.value) ? candidate.value.metrics : void 0;
      if (!isRecord(metricData) || Object.values(metricData).some((v) => typeof v !== "number" || !Number.isFinite(v)))
        throw new StrategyFault(
          "candidate-metrics",
          `Candidate ${candidate.name} needs a finite numeric metric map`
        );
      const metrics = metricData;
      for (const metric of [node.objective.metric, ...node.constraints.map((c) => c.metric)])
        if (!Object.hasOwn(metrics, metric))
          throw new StrategyFault("missing-metric", `Candidate ${candidate.name} has no ${metric} metric`);
      const violations = node.constraints.filter((c) => !satisfies(metrics[c.metric], c)).map((c) => `${c.metric}=${metrics[c.metric]} violates ${c.op} ${c.value}`);
      evaluated.push({
        name: candidate.name,
        status: violations.length ? "infeasible" : "feasible",
        metrics,
        violations,
        reason: violations.join("; ") || "Feasible",
        value: candidate.value
      });
    }
    const feasible = evaluated.filter((e) => e.status === "feasible").sort((a, b) => {
      const delta = a.metrics[node.objective.metric] - b.metrics[node.objective.metric];
      return (node.objective.direction === "min" ? delta : -delta) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    }), winner = feasible[0];
    const decision2 = immutable({
      nodeId: node.id,
      objective: node.objective,
      constraints: node.constraints,
      tieBreak: "lexicographic candidate name (code unit order)",
      winner: winner?.name ?? null,
      alternatives: evaluated.map(({ value: value2, ...entry }) => ({
        ...entry,
        selected: entry.name === winner?.name
      }))
    });
    evidence("selection", decision2);
    if (!winner)
      throw new StrategyRejected("no-feasible-candidate", "No feasible optimization candidate", {
        objective: node.objective,
        constraints: node.constraints
      });
    if (node.decisionAs) frame.bindings.set(node.decisionAs, decision2);
    return winner.value;
  },
  *repeatUntilStable(node, { current, frame, call, evidence, sub }) {
    const identity = function* (v) {
      return fingerprint(node.identity ? yield* call(node.identity, "analysis", v, {}) : semanticIdentity(v));
    };
    let previous = current, previousKey = yield* identity(current);
    const seen = /* @__PURE__ */ new Set([previousKey]);
    for (let i = 1; i <= node.maxIterations; i++) {
      const next = yield* sub(node.body, `iteration[${i}]`, previous, {
        ...copyFrame(frame),
        iteration: i
      }), key2 = yield* identity(next);
      evidence("iteration", {
        iteration: i,
        before: previousKey,
        after: key2,
        stable: key2 === previousKey
      });
      if (key2 === previousKey) {
        return next;
      }
      if (seen.has(key2)) throw new StrategyFault("cycle", `Transformation cycle detected at iteration ${i}`);
      seen.add(key2);
      previous = next;
      previousKey = key2;
    }
    throw new StrategyFault(
      "nonconvergence",
      `Fixpoint did not converge within ${node.maxIterations} iterations`
    );
  },
  *require(node, { current, frame, evaluate, call, evidence }) {
    const result = yield* call(
      node.analysis,
      "analysis",
      evaluate(node.input, current),
      evaluate(node.args, {})
    );
    frame.bindings.set(node.as, result);
    evidence("analysis", { binding: node.as, value: result });
    return current;
  },
  *attempt(node, { frame, evidence, sub, skip }) {
    try {
      const value2 = yield* sub(node.body, "body");
      skip(node.fallback, `fallback`, frame, "Attempt succeeded; fallback was not needed");
      return value2;
    } catch (error) {
      if (!(error instanceof StrategyRejected) || node.codes && !node.codes.includes(error.code)) {
        skip(node.fallback, `fallback`, frame, "Failure does not match recoverable rejection policy");
        throw error;
      }
      evidence("recovery", { rejection: errorInfo(error), fallback: node.fallback.id });
      return yield* sub(node.fallback, "fallback");
    }
  }
};
function registerStrategyLeaf(kind, schema, handle) {
  registerLeafSchema(kind, schema);
  Object.defineProperty(handlers, kind, { value: handle, enumerable: true });
}
function execute(plan2, registry, input, options = {}) {
  return driveAsync(executeSteps(plan2, registry, input, options));
}
function* executeSteps(plan2, registry, input, options = {}) {
  assertValid(plan2, registry);
  const snapshot = immutable(plan2), algorithms = registry.snapshot(), initial = immutable(input);
  const maxSteps = options.maxSteps ?? 1e5, maxDepth = options.maxDepth ?? 256, maxConcurrency = options.maxConcurrency ?? 8;
  for (const [name, value3] of Object.entries({ maxSteps, maxDepth, maxConcurrency }))
    if (!Number.isSafeInteger(value3) || value3 <= 0) throw new Error(`${name} must be a positive integer`);
  const planRevision = fingerprint(snapshot), id = options.id ?? `${snapshot.id}:${planRevision.slice(0, 12)}:run${++executionCounter}`;
  const startedAt = Date.now(), records = [], events = [];
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) cancel();
  else options.signal?.addEventListener("abort", cancel, { once: true });
  let steps = 0, nextId = 0, observer = options.onEvent;
  const emit = (type, record2, data) => {
    const event = immutable({
      sequence: events.length + 1,
      type,
      executionId: record2.id,
      nodeId: record2.nodeId,
      ...data === void 0 ? {} : { data }
    });
    events.push(event);
    if (observer) {
      try {
        observer(event);
      } catch (e) {
        observer = void 0;
        const diagnostic = immutable({
          label: "observer-error",
          data: { message: e instanceof Error ? e.message : String(e) }
        });
        record2.evidence.push(diagnostic);
        events.push(
          immutable({
            sequence: events.length + 1,
            type: "evidence",
            executionId: record2.id,
            nodeId: record2.nodeId,
            data: diagnostic
          })
        );
      }
    }
  };
  const check = () => {
    if (controller.signal.aborted)
      throw new StrategyCancelled(
        typeof controller.signal.reason === "string" ? controller.signal.reason : void 0
      );
  };
  function evaluate(template, current, frame, defaultValue) {
    if (template === void 0) return defaultValue;
    function visit(value3) {
      if (Array.isArray(value3)) return value3.map(visit);
      if (!isRecord(value3)) return value3;
      if (Object.hasOwn(value3, "$literal")) return value3.$literal;
      if (Object.hasOwn(value3, "$ref")) {
        const reference = value3;
        let result;
        switch (reference.$ref) {
          case "input":
            result = initial;
            break;
          case "current":
            result = current;
            break;
          case "binding":
            if (!frame.bindings.has(reference.name))
              throw new StrategyFault("unbound-reference", `Binding ${reference.name} is unavailable`);
            result = frame.bindings.get(reference.name);
            break;
          case "iteration":
            if (frame.iteration === void 0)
              throw new StrategyFault("unbound-reference", "iteration is unavailable");
            result = frame.iteration;
            break;
        }
        for (const segment of reference.path ?? []) {
          if (result === null || typeof result !== "object" || !Object.hasOwn(result, segment))
            throw new StrategyFault(
              "reference-path",
              `Reference ${reference.$ref}${reference.name ? `(${reference.name})` : ""} has no own path ${JSON.stringify(reference.path)}`
            );
          result = result[segment];
        }
        return result;
      }
      return Object.fromEntries(Object.entries(value3).map(([key2, entry]) => [key2, visit(entry)]));
    }
    return immutable(visit(template));
  }
  function newRecord(node, inputValue, parent, path, frame, status2) {
    if (++steps > maxSteps)
      throw new StrategyFault(
        "step-budget",
        `Strategy exceeded ${maxSteps} node visits, including skipped nodes`
      );
    const r = {
      id: `${id}/e${++nextId}`,
      nodeId: node.id,
      kind: node.kind,
      ...parent ? { parentId: parent.id } : {},
      path,
      status: status2,
      startedAt: Date.now(),
      ...inputValue === void 0 ? {} : { input: inputValue },
      links: [],
      evidence: [],
      children: [],
      ...frame.iteration === void 0 ? {} : { iteration: frame.iteration },
      ...frame.branch === void 0 ? {} : { branch: frame.branch }
    };
    records.push(r);
    parent?.children.push(r.id);
    return r;
  }
  function evidence(record2, label, data) {
    const entry = immutable({ label, data });
    record2.evidence.push(entry);
    emit("evidence", record2, entry);
  }
  function skip(node, parent, path, frame, reason) {
    const r = newRecord(node, void 0, parent, path, frame, "skipped");
    r.endedAt = r.startedAt;
    r.durationMs = 0;
    r.evidence.push({ label: "skip", data: { reason } });
    emit("skip", r, { reason });
    for (const child of childNodes(node)) skip(child.node, r, `${path}/${child.slot}`, frame, reason);
  }
  let activeCalls = 0;
  const waitingCalls = [];
  function* acquire() {
    check();
    if (activeCalls < maxConcurrency) {
      activeCalls++;
      yield void 0;
      return;
    }
    yield new Promise((resolve, reject) => {
      const waiter = {
        resolve: () => {
          controller.signal.removeEventListener("abort", waiter.abort);
          activeCalls++;
          resolve();
        },
        reject,
        abort: () => {
          const i = waitingCalls.indexOf(waiter);
          if (i >= 0) waitingCalls.splice(i, 1);
          controller.signal.removeEventListener("abort", waiter.abort);
          reject(new StrategyCancelled());
        }
      };
      waitingCalls.push(waiter);
      controller.signal.addEventListener("abort", waiter.abort, { once: true });
    });
  }
  function release2() {
    activeCalls--;
    const next = waitingCalls.shift();
    next?.resolve();
  }
  function* call(ref5, kind, current, args, record2) {
    check();
    const algorithm2 = algorithms.get(ref5, kind);
    yield* acquire();
    let active = true;
    evidence(record2, "algorithm", { id: ref5.id, version: ref5.version, kind });
    const ensure = () => {
      if (!active)
        throw new StrategyFault("closed-context", "Algorithm context cannot be used after its return");
    };
    const ctx = {
      signal: controller.signal,
      executionId: record2.id,
      nodeId: record2.nodeId,
      path: record2.path,
      link(link) {
        ensure();
        if (!link || typeof link.taskId !== "string" || !link.taskId)
          throw new StrategyFault("invalid-link", "Execution links require taskId");
        const item = immutable(link);
        record2.links.push(item);
        emit("link", record2, item);
      },
      record(label, data) {
        ensure();
        evidence(record2, label, data);
      },
      reject(code, message, data) {
        ensure();
        throw new StrategyRejected(code, message, data === void 0 ? void 0 : immutable(data));
      }
    };
    try {
      check();
      const value3 = algorithm2.steps ? yield* algorithm2.steps(ctx, immutable(current), immutable(args)) : yield* wait(algorithm2.run(ctx, immutable(current), immutable(args)));
      check();
      return immutable(value3);
    } catch (error2) {
      if (controller.signal.aborted && (error2 instanceof StrategyRejected || error2 instanceof Error && error2.name === "AbortError"))
        throw new StrategyCancelled();
      throw error2;
    } finally {
      active = false;
      release2();
    }
  }
  function* group(items, limit2, runItem, skipItem) {
    const results = new Array(items.length), errors = [];
    let cursor = 0, stopped = false;
    function* worker() {
      while (!stopped) {
        const index = cursor++;
        if (index >= items.length) return;
        try {
          results[index] = yield* runItem(items[index], index);
        } catch (error2) {
          errors.push({ index, error: error2 });
          stopped = true;
        }
      }
    }
    const workers = Math.min(items.length, limit2, maxConcurrency);
    if (workers === 1) yield* worker();
    else if (workers > 1) yield Promise.all(Array.from({ length: workers }, () => driveAsync(worker())));
    for (let i = Math.min(cursor, items.length); i < items.length; i++) skipItem(items[i], i);
    if (errors.length) {
      const fatal = errors.filter(
        (x) => !(x.error instanceof StrategyCancelled) && !(x.error instanceof StrategyRejected)
      );
      const cancelled = errors.filter((x) => x.error instanceof StrategyCancelled);
      const selected = fatal.length ? fatal : controller.signal.aborted && cancelled.length ? cancelled : errors;
      throw selected.sort((a, b) => a.index - b.index)[0].error;
    }
    check();
    return results;
  }
  function* run2(node, current, frame, parent, path, depth) {
    const r = newRecord(node, current, parent, path, frame, "running"), clock = performance.now();
    try {
      emit("start", r);
      check();
      if (depth > maxDepth)
        throw new StrategyFault("depth-budget", `Strategy exceeded execution depth ${maxDepth}`);
      const sub = (child, slot, value4 = current, childFrame = copyFrame(frame)) => run2(child, value4, childFrame, r, `${path}/${slot}`, depth + 1);
      const handle = handlers[node.kind];
      const value3 = yield* handle(node, {
        current,
        frame,
        maxConcurrency,
        evaluate: (template, fallback, value4 = current) => evaluate(template, value4, frame, fallback),
        call: (ref5, kind, value4, args) => call(ref5, kind, value4, args, r),
        evidence: (label, data) => evidence(r, label, data),
        sub,
        skip: (child, slot, childFrame, reason) => skip(child, r, `${path}/${slot}`, childFrame, reason),
        group
      });
      check();
      const output = immutable(value3);
      if (node.bind) frame.bindings.set(node.bind, output);
      r.output = output;
      r.status = "succeeded";
      r.endedAt = Date.now();
      r.durationMs = performance.now() - clock;
      emit("finish", r, { status: r.status });
      return output;
    } catch (error2) {
      r.status = statusFor(error2);
      r.error = errorInfo(error2);
      r.endedAt = Date.now();
      r.durationMs = performance.now() - clock;
      emit("finish", r, { status: r.status, error: r.error });
      throw error2;
    }
  }
  let value2, error, status = "succeeded";
  try {
    value2 = yield* run2(snapshot.root, initial, { bindings: /* @__PURE__ */ new Map() }, void 0, "root", 0);
  } catch (e) {
    error = e;
    status = statusFor(e);
  } finally {
    options.signal?.removeEventListener("abort", cancel);
  }
  return immutable({
    formatVersion: 1,
    id,
    plan: snapshot,
    planRevision,
    registry: algorithms.list(),
    status,
    input: initial,
    ...status === "succeeded" ? { value: value2 } : {},
    ...error === void 0 ? {} : { error: errorInfo(error) },
    records,
    events,
    startedAt,
    endedAt: Date.now()
  });
}
async function executeOrThrow(plan2, registry, input, options = {}) {
  const result = await execute(plan2, registry, input, options);
  if (result.status !== "succeeded") throw new StrategyExecutionError(result);
  return result;
}

// ../wesen/cw-r5/src/framework/strategy/leaves.ts
var isArtifact = (x) => !!x && typeof x === "object" && typeof x.revision === "string" && "value" in x;
function passAlgorithm(pass, options = {}) {
  function* steps(ctx, input, args) {
    if (!isArtifact(input))
      ctx.reject("not-an-artifact", `${pass.id} needs an artifact as its current value`);
    const o = yield* runSteps(step(pass, { params: args, also: options.also }), input, {
      manager: options.manager,
      store: options.store,
      origin: options.origin
    });
    if ("result" in o) {
      options.onResult?.(o.result);
      ctx.record("pass", {
        pass: pass.id,
        changed: o.result.changed,
        edits: o.result.edits,
        revision: o.result.artifact.revision
      });
      return o.result.artifact;
    }
    if (o.status === "rejected" || o.status === "undecided")
      ctx.reject("contract-rejected", o.error.message, o.error.evidence);
    throw o.error;
  }
  return {
    id: pass.id,
    version: pass.version,
    kind: "transform",
    description: pass.description,
    steps,
    run: (ctx, input, args) => driveAsync(steps(ctx, input, args))
  };
}

// ../wesen/cw-r5/src/framework/strategy/serialization.ts
function serialize(plan2, pretty = true) {
  assertValid(plan2);
  const json = canonical(plan2);
  return pretty ? JSON.stringify(JSON.parse(json), null, 2) : json;
}
function deserialize(text2, registry) {
  const value2 = JSON.parse(text2);
  assertValid(value2, registry);
  return immutable(value2);
}

// ../wesen/cw-r5/src/stdlib/index.ts
var stdlib_exports = {};
__export(stdlib_exports, {
  BINARY32: () => BINARY32,
  BINARY64: () => BINARY64,
  BITS: () => BITS,
  BOT: () => BOT,
  CANONICAL_NAN: () => CANONICAL_NAN,
  DataflowError: () => DataflowError,
  I32_MAX: () => I32_MAX,
  I32_MIN: () => I32_MIN,
  NUMBERS: () => NUMBERS,
  Rng: () => Rng,
  TOP: () => TOP,
  add: () => add,
  binary32: () => binary32,
  campaign: () => campaign,
  constant: () => constant,
  constantBound: () => constantBound,
  csgCmpPairs: () => csgCmpPairs,
  depthFirst: () => depthFirst,
  direction: () => direction,
  distanceVector: () => distanceVector,
  dominates: () => dominates,
  dominatorTree: () => dominatorTree,
  dominators: () => dominators,
  enumerateCases: () => enumerateCases,
  exactSum: () => exactSum,
  exhaustiveCases: () => exhaustiveCases,
  firstMatch: () => firstMatch,
  flatLattice: () => flatLattice,
  fmaBound: () => fmaBound,
  fmaF32: () => fmaF32,
  fromBits: () => fromBits,
  fusedSumBound: () => fusedSumBound,
  indexRules: () => indexRules,
  instantiate: () => instantiate,
  intervalLattice: () => intervalLattice,
  isNaNBits: () => isNaNBits,
  isZero: () => isZero,
  lattice: () => lattice,
  liveness: () => liveness,
  mapLattice: () => mapLattice,
  match: () => match,
  median: () => median,
  minmax: () => minmax,
  naturalLoops: () => naturalLoops,
  opBound: () => opBound,
  orderViolation: () => orderViolation,
  patternVars: () => patternVars,
  plain: () => plain,
  polyConstant: () => polyConstant,
  polyConstantValue: () => polyConstantValue,
  polyEqual: () => polyEqual,
  polyModulo: () => polyModulo,
  polyMonomials: () => polyMonomials,
  polyPlus: () => polyPlus,
  polySymbol: () => polySymbol,
  polyText: () => polyText,
  polyTimes: () => polyTimes,
  polynomialOf: () => polynomialOf,
  predecessors: () => predecessors2,
  reachableBlocks: () => reachableBlocks,
  rewriteBottomUp: () => rewriteBottomUp,
  rewriteInnermost: () => rewriteInnermost,
  sampleCases: () => sampleCases,
  setLattice: () => setLattice,
  solve: () => solve,
  solveFor: () => solveFor,
  stripMine: () => stripMine,
  stronglyConnected: () => stronglyConnected,
  structuralEqual: () => structuralEqual,
  structuralHash: () => structuralHash,
  substitute: () => substitute,
  sumBound: () => sumBound,
  templateVars: () => templateVars,
  toBits: () => toBits,
  value: () => value,
  variable: () => variable,
  verifyRule: () => verifyRule,
  wrapWord: () => wrapWord
});

// ../wesen/cw-r5/src/stdlib/lattice/lattices.ts
function setLattice() {
  return {
    name: "set",
    infiniteHeight: false,
    bottom: () => /* @__PURE__ */ new Set(),
    join(a, b) {
      if (!b.size) return a;
      if (!a.size) return b;
      const out = new Set(a);
      for (const x of b) out.add(x);
      return out;
    },
    equal: (a, b) => a.size === b.size && [...a].every((x) => b.has(x)),
    encode: (v) => [...v].sort((x, y) => x < y ? -1 : x > y ? 1 : 0),
    decode: (j) => new Set(j)
  };
}
var TOP = "varies";
var BOT = "unknown";
function flatLattice() {
  const same2 = (a, b) => a === b || typeof a === "object" && typeof b === "object" && JSON.stringify(a.value) === JSON.stringify(b.value);
  return {
    name: "flat",
    infiniteHeight: false,
    bottom: () => BOT,
    join: (a, b) => a === BOT ? b : b === BOT ? a : same2(a, b) ? a : TOP,
    equal: same2,
    encode: (v) => typeof v === "object" ? { value: v.value } : v,
    decode: (j) => j
  };
}
var I32_MIN = -2147483648;
var I32_MAX = 2147483647;
function intervalLattice(min = I32_MIN, max = I32_MAX, thresholds = []) {
  const top = [min, max];
  return {
    name: "interval",
    infiniteHeight: true,
    top,
    bottom: () => null,
    join: (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])],
    equal: (a, b) => a === b || !!a && !!b && a[0] === b[0] && a[1] === b[1],
    encode: (v) => v ? [v[0], v[1]] : null,
    decode: (j) => j === null ? null : [j[0], j[1]],
    /** Standard widening: a bound that moved jumps to the nearest threshold (the extreme without thresholds). */
    widen(old, next) {
      if (!old) return next;
      if (!next) return old;
      const down = (n) => {
        let best = min;
        for (const t of thresholds) if (t <= n && t > best) best = t;
        return best;
      };
      const up = (n) => {
        let best = max;
        for (const t of thresholds) if (t >= n && t < best) best = t;
        return best;
      };
      return [next[0] < old[0] ? down(next[0]) : old[0], next[1] > old[1] ? up(next[1]) : old[1]];
    }
  };
}
function mapLattice(inner) {
  const isBottom = (v) => inner.equal(v, inner.bottom());
  return {
    name: `map(${inner.name})`,
    inner,
    infiniteHeight: inner.infiniteHeight,
    bottom: () => /* @__PURE__ */ new Map(),
    join(a, b) {
      if (!b.size) return a;
      if (!a.size) return b;
      const out = new Map(a);
      for (const [k, v] of b) out.set(k, out.has(k) ? inner.join(out.get(k), v) : v);
      return out;
    },
    equal(a, b) {
      const keys = /* @__PURE__ */ new Set([...a.keys(), ...b.keys()]);
      for (const k of keys) {
        const x = a.get(k) ?? inner.bottom(), y = b.get(k) ?? inner.bottom();
        if (!inner.equal(x, y)) return false;
      }
      return true;
    },
    encode(v) {
      const out = {};
      for (const k of [...v.keys()].sort((x, y) => x < y ? -1 : x > y ? 1 : 0))
        if (!isBottom(v.get(k))) out[String(k)] = inner.encode(v.get(k));
      return out;
    },
    decode(j) {
      const out = /* @__PURE__ */ new Map();
      for (const [k, x] of Object.entries(j))
        out.set(/^-?\d+$/.test(k) ? Number(k) : k, inner.decode(x));
      return out;
    }
  };
}
var lattice = {
  set: setLattice,
  flat: flatLattice,
  interval: intervalLattice,
  map: mapLattice,
  TOP,
  BOT
};

// ../wesen/cw-r5/src/stdlib/flow/liveness.ts
function reachableBlocks(graph) {
  const seen = /* @__PURE__ */ new Set(), stack = [graph.entry ?? 0];
  while (stack.length) {
    const b = stack.pop();
    if (seen.has(b)) continue;
    seen.add(b);
    for (const s of graph.blocks[b].succ) if (!seen.has(s)) stack.push(s);
  }
  return seen;
}
function liveness(graph, scope) {
  const blocks = graph.blocks, entry = graph.entry ?? 0;
  const use = blocks.map((b) => b.uses), def = blocks.map((b) => b.defs);
  const succ = blocks.map((b) => b.succ.map(String));
  const preds = blocks.map(() => []);
  blocks.forEach((b, k) => {
    for (const s of b.succ) preds[s].push(String(k));
  });
  const reachable = reachableBlocks(graph);
  const faked = scope === "all-blocks" ? blocks.map((_, k) => k).filter((k) => !reachable.has(k)) : [];
  for (const u of faked) succ[entry].push(String(u)), preds[u].push(String(entry));
  const fake = new Set(faked.map(String));
  const flow = {
    entry: String(entry),
    blocks: blocks.map((_, k) => String(k)),
    succ: (b) => succ[Number(b)],
    preds: (b) => preds[Number(b)]
  };
  const solution = solve(flow, {
    direction: "backward",
    lattice: setLattice(),
    transfer: (b, out) => {
      const k = Number(b), inn = new Set(use[k]);
      for (const r of out) if (!def[k].has(r)) inn.add(r);
      return inn;
    },
    edge: fake.size > 0 ? (from, to, v) => from === String(entry) && fake.has(to) ? /* @__PURE__ */ new Set() : v : void 0
  });
  const empty = /* @__PURE__ */ new Set();
  return {
    in: blocks.map((_, k) => solution.in.get(String(k)) ?? empty),
    out: blocks.map((_, k) => solution.out.get(String(k)) ?? empty)
  };
}

// ../wesen/cw-r5/src/stdlib/num/minmax.ts
var NUMBERS = {
  isNaN: Number.isNaN,
  compare: (a, b) => {
    if (a < b) return -1;
    if (a > b) return 1;
    if (!Object.is(a, b)) return Object.is(a, -0) ? -1 : 1;
    return 0;
  },
  nan: NaN
};
function minmax(profile, domain) {
  const pick = (a, b, max) => {
    if (domain.isNaN(a)) return profile === "minimum" ? domain.nan : domain.isNaN(b) ? domain.nan : b;
    if (domain.isNaN(b)) return profile === "minimum" ? domain.nan : a;
    const c = domain.compare(a, b);
    return max ? c < 0 ? b : a : c > 0 ? b : a;
  };
  return { min: (a, b) => pick(a, b, false), max: (a, b) => pick(a, b, true) };
}

// ../wesen/cw-r5/src/stdlib/num/binary32.ts
var CANONICAL_NAN = 2143289344;
var SIGN = -2147483648;
var F = new Float32Array(1);
var I = new Int32Array(F.buffer);
function fromBits(bits2) {
  I[0] = bits2;
  return F[0];
}
function toBits(x) {
  if (x !== x) return CANONICAL_NAN;
  F[0] = x;
  return I[0];
}
var isNaNBits = (b) => (b & 2147483647) > 2139095040;
var order = (b) => b < 0 ? -(b & 2147483647) - 1 : b;
var BITS = {
  isNaN: isNaNBits,
  compare: (a, b) => {
    const x = order(a), y = order(b);
    return x < y ? -1 : x > y ? 1 : 0;
  },
  nan: CANONICAL_NAN
};
function round(a, f) {
  if (a << 1 >>> 0 >= 2516582400) return a;
  return toBits(f(fromBits(a))) & 2147483647 | a & SIGN;
}
function toInt(a, unsigned) {
  if (isNaNBits(a)) return unsigned ? -1 : 2147483647;
  const t = Math.trunc(fromBits(a));
  if (unsigned) return t < 0 ? 0 : t >= 4294967296 ? -1 : t | 0;
  return t >= 2147483648 ? 2147483647 : t < -2147483648 ? -2147483648 : t | 0;
}
function binary32(profile) {
  const { min, max } = minmax(profile, BITS);
  return {
    add: (a, b) => toBits(fromBits(a) + fromBits(b)),
    sub: (a, b) => toBits(fromBits(a) - fromBits(b)),
    mul: (a, b) => toBits(fromBits(a) * fromBits(b)),
    div: (a, b) => toBits(fromBits(a) / fromBits(b)),
    min,
    max,
    copysign: (a, b) => a & 2147483647 | b & SIGN,
    eq: (a, b) => +(fromBits(a) === fromBits(b)),
    ne: (a, b) => +(fromBits(a) !== fromBits(b)),
    lt: (a, b) => +(fromBits(a) < fromBits(b)),
    gt: (a, b) => +(fromBits(a) > fromBits(b)),
    le: (a, b) => +(fromBits(a) <= fromBits(b)),
    ge: (a, b) => +(fromBits(a) >= fromBits(b)),
    neg: (a) => a ^ SIGN,
    abs: (a) => a & 2147483647,
    sqrt: (a) => toBits(Math.sqrt(fromBits(a))),
    floor: (a) => round(a, Math.floor),
    ceil: (a) => round(a, Math.ceil),
    trunc: (a) => round(a, Math.trunc),
    toInt: (a) => toInt(a, false),
    toUnsigned: (a) => toInt(a, true),
    fromInt: (a) => toBits(a | 0),
    fromUnsigned: (a) => toBits(a >>> 0)
  };
}

// ../wesen/cw-r5/src/stdlib/num/fma.ts
var bits = new Float64Array(1);
var words = new Uint32Array(bits.buffer);
var LOW = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ? 0 : 1;
var HIGH = 1 - LOW;
function fmaF32(x, y, z) {
  const p = x * y, s = p + z;
  if (!Number.isFinite(s)) return Math.fround(s);
  const zs = s - p, t = p - (s - zs) + (z - zs);
  if (t === 0) return Math.fround(s);
  bits[0] = s;
  if ((words[LOW] & 1) === 0) {
    if (t > 0 === s > 0) words[LOW] += 1;
    else if (words[LOW] === 0) {
      words[LOW] = 4294967295;
      words[HIGH] -= 1;
    } else words[LOW] -= 1;
  }
  return Math.fround(bits[0]);
}

// ../wesen/cw-r5/src/stdlib/num/error-bound.ts
var BINARY32 = {
  u: 2 ** -24,
  eta: 2 ** -150,
  max: (2 - 2 ** -23) * 2 ** 127,
  round: Math.fround
};
var BINARY64 = {
  u: 2 ** -53,
  eta: 2 ** -1075,
  max: Number.MAX_VALUE,
  round: (x) => x
};
function claim(format, y, e) {
  return Math.abs(y) + e <= format.max ? e : Infinity;
}
function rounded(format, y, p) {
  return claim(format, y, p + format.u * (Math.abs(y) + p) + format.eta);
}
function constantBound(format, c) {
  return claim(format, c, Math.abs(format.round(c) - c));
}
function opBound(format, op, a, ea, b, eb, y) {
  switch (op) {
    case "+":
    case "-":
      return claim(format, y, ea + eb + format.u * (Math.abs(y) + ea + eb));
    case "*":
      return rounded(format, y, Math.abs(a) * eb + Math.abs(b) * ea + ea * eb);
    case "/":
      return eb < Math.abs(b) ? rounded(format, y, (ea + Math.abs(y) * eb) / (Math.abs(b) - eb)) : Infinity;
    case "neg":
      return ea;
    case "max":
    case "min":
      return claim(format, y, Math.max(ea, eb));
    case "exp":
      return rounded(format, y, y * Math.expm1(ea));
    case "log":
      return ea < a ? rounded(format, y, -Math.log1p(-ea / a)) : Infinity;
    case "sqrt":
      return ea <= a ? rounded(format, y, Math.sqrt(a) - Math.sqrt(a - ea)) : Infinity;
    case "tanh": {
      const t = Math.tanh(Math.max(0, Math.abs(a) - ea));
      return rounded(format, y, ea < Infinity ? ea * (1 - t * t) : Infinity);
    }
  }
}
function sumBound(format, n, magnitudes, errors) {
  if (n <= 1) return errors < Infinity ? errors : Infinity;
  const k = (n - 1) * format.u, gamma = k / (1 - k);
  return k < 1 && (1 + gamma) * magnitudes <= format.max ? errors + gamma * magnitudes : Infinity;
}
function fmaBound(format, a, ea, b, eb, c, ec, y) {
  return rounded(format, y, Math.abs(a) * eb + Math.abs(b) * ea + ea * eb + ec);
}
function fusedSumBound(format, n, magnitudes, errors) {
  if (n === 0) return 0;
  const k = n * format.u, gamma = k / (1 - k), eta = n * format.eta * (1 + gamma);
  return k < 1 && (1 + gamma) * magnitudes + eta <= format.max ? errors + gamma * magnitudes + eta : Infinity;
}

// ../wesen/cw-r5/src/stdlib/num/exact-sum.ts
function exactSum(xs) {
  const partials = [];
  for (let x of xs) {
    let i = 0;
    for (let y of partials) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi2 = x + y, lo2 = y - (hi2 - x);
      if (lo2 !== 0) partials[i++] = lo2;
      x = hi2;
    }
    partials.length = i;
    partials.push(x);
  }
  let n = partials.length;
  if (n === 0) return 0;
  let hi = partials[--n], lo = 0;
  while (n > 0) {
    const x = hi, y = partials[--n];
    hi = x + y;
    lo = y - (hi - x);
    if (lo !== 0) break;
  }
  if (n > 0 && (lo < 0 && partials[n - 1] < 0 || lo > 0 && partials[n - 1] > 0)) {
    const y = lo * 2, x = hi + y;
    if (y === x - hi) hi = x;
  }
  return hi;
}

// ../wesen/cw-r5/src/stdlib/graph/dpccp.ts
var lowest = (mask) => 31 - Math.clz32(mask & -mask);
function neighbours(adj, set) {
  let n = 0;
  for (let m = set; m; m &= m - 1) n |= adj[lowest(m)];
  return n & ~set;
}
function* subsets(set) {
  for (let s = set; s; s = s - 1 & set) yield s;
}
function csgCmpPairs(adj) {
  const n = adj.length, out = [];
  const csgRec = (s, x, emit) => {
    const nb = neighbours(adj, s) & ~x;
    for (const t of subsets(nb)) emit(s | t);
    for (const t of subsets(nb)) csgRec(s | t, x | nb, emit);
  };
  const cmp = (s1) => {
    const x = s1 | (1 << lowest(s1) + 1) - 1;
    const nb = neighbours(adj, s1) & ~x;
    for (let v = n - 1; v >= 0; v--)
      if (nb & 1 << v) {
        out.push([s1, 1 << v]);
        csgRec(1 << v, x | nb & (1 << v + 1) - 1, (s2) => out.push([s1, s2]));
      }
  };
  for (let i = n - 1; i >= 0; i--) {
    cmp(1 << i);
    csgRec(1 << i, (1 << i + 1) - 1, cmp);
  }
  return out;
}

// ../wesen/cw-r5/src/stdlib/graph/digraph.ts
function predecessors2(graph) {
  const preds = new Map(graph.nodes.map((n) => [n, []]));
  for (const b of graph.nodes) for (const s of graph.succ(b)) preds.get(s).push(b);
  return preds;
}

// ../wesen/cw-r5/src/stdlib/graph/dominators.ts
function dominators(graph) {
  const { rpo } = depthFirst(graph);
  const index = new Map(rpo.map((n, i) => [n, i])), preds = predecessors2(graph), entry = rpo[0], idom = /* @__PURE__ */ new Map([[entry, entry]]);
  const meet = (a, b) => {
    while (a !== b) {
      while (index.get(a) > index.get(b)) a = idom.get(a);
      while (index.get(b) > index.get(a)) b = idom.get(b);
    }
    return a;
  };
  let rounds = 0;
  for (let changed = true; changed; rounds++) {
    changed = false;
    for (const n of rpo) {
      if (n === entry) continue;
      let pick = null;
      for (const p of preds.get(n)) if (idom.has(p)) pick = pick === null ? p : meet(p, pick);
      if (pick !== null && idom.get(n) !== pick) {
        idom.set(n, pick);
        changed = true;
      }
    }
  }
  return { idom, rpo, rounds };
}
function dominates(idom, a, b) {
  let x = b;
  while (x !== null && x !== void 0) {
    if (x === a) return true;
    const parent = idom.get(x);
    if (parent === x) return false;
    x = parent;
  }
  return false;
}
function dominatorTree(idom) {
  const children2 = /* @__PURE__ */ new Map();
  for (const n of idom.keys()) children2.set(n, []);
  for (const [child, parent] of idom)
    if (parent !== null && child !== parent) children2.get(parent).push(child);
  return children2;
}

// ../wesen/cw-r5/src/stdlib/graph/loops.ts
function naturalLoops(graph) {
  const { idom } = dominators(graph), preds = predecessors2(graph), latches = /* @__PURE__ */ new Map();
  for (const b of graph.nodes)
    for (const s of graph.succ(b))
      if (dominates(idom, s, b)) {
        const group = latches.get(s);
        if (!group) latches.set(s, [b]);
        else if (!group.includes(b)) group.push(b);
      }
  const out = [];
  for (const [header, group] of latches) {
    const body = /* @__PURE__ */ new Set([header]), work = [...group];
    while (work.length) {
      const x = work.pop();
      if (body.has(x)) continue;
      body.add(x);
      work.push(...preds.get(x));
    }
    const outside = preds.get(header).filter((q) => !body.has(q)), preheader = outside.length === 1 && graph.succ(outside[0]).length === 1 ? outside[0] : null, exits = /* @__PURE__ */ new Set();
    for (const x of body) for (const y of graph.succ(x)) if (!body.has(y)) exits.add(y);
    out.push({ header, latches: group, body: [...body], exits: [...exits], preheader });
  }
  return out;
}

// ../wesen/cw-r5/src/stdlib/graph/scc.ts
function stronglyConnected(graph) {
  const index = /* @__PURE__ */ new Map(), low = /* @__PURE__ */ new Map(), component = /* @__PURE__ */ new Map(), onStack = /* @__PURE__ */ new Set(), stack = [];
  const members = [], cyclic = [];
  let n = 0;
  for (const root of graph.nodes) {
    if (index.has(root)) continue;
    const work = [{ node: root, i: 0 }];
    index.set(root, n);
    low.set(root, n++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const ss = graph.succ(top.node);
      if (top.i < ss.length) {
        const s = ss[top.i++];
        if (!index.has(s)) {
          index.set(s, n);
          low.set(s, n++);
          stack.push(s);
          onStack.add(s);
          work.push({ node: s, i: 0 });
        } else if (onStack.has(s)) low.set(top.node, Math.min(low.get(top.node), index.get(s)));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].node;
        low.set(parent, Math.min(low.get(parent), low.get(top.node)));
      }
      if (low.get(top.node) === index.get(top.node)) {
        const id = members.length, ms = [];
        for (; ; ) {
          const x = stack.pop();
          onStack.delete(x);
          component.set(x, id);
          ms.push(x);
          if (x === top.node) break;
        }
        members.push(ms);
        cyclic.push(ms.length > 1 || graph.succ(top.node).includes(top.node));
      }
    }
  }
  return { component, members, cyclic };
}

// ../wesen/cw-r5/src/stdlib/affine/forms.ts
var constant = (value2) => ({ constant: value2, terms: [] });
var variable = (name) => ({ constant: 0, terms: [[name, 1]] });
function add(a, b, scale = 1) {
  const big = (n) => BigInt(n);
  const terms = new Map(a.terms.map(([name, k]) => [name, big(k)]));
  for (const [name, k] of b.terms) terms.set(name, (terms.get(name) ?? 0n) + big(k) * big(scale));
  const result = {
    constant: Number(big(a.constant) + big(b.constant) * big(scale)),
    terms: [...terms].filter(([, k]) => k !== 0n).map(([name, k]) => [name, Number(k)]).sort(([x], [y]) => x < y ? -1 : 1)
  };
  if (![result.constant, ...result.terms.map(([, k]) => k)].every(Number.isSafeInteger))
    throw Error("Affine integer overflow");
  return result;
}
function substitute(a, bindings) {
  return a.terms.reduce(
    (v, [name, k]) => add(v, bindings.get(name) ?? variable(name), k),
    constant(a.constant)
  );
}
function value(a, env) {
  return a.terms.reduce((v, [name, k]) => v + env.get(name) * k, a.constant);
}
function plain(a) {
  return a.constant === 0 && a.terms.length === 1 && a.terms[0][1] === 1 ? a.terms[0][0] : void 0;
}

// ../wesen/cw-r5/src/stdlib/affine/distances.ts
function distanceVector(axes, indices) {
  return axes.map((axis, p) => add(variable(axis), indices[p], -1));
}
var isZero = (a) => a.constant === 0 && a.terms.length === 0;

// ../wesen/cw-r5/src/stdlib/affine/directions.ts
function direction(distance) {
  if (distance.terms.length) return "*";
  return distance.constant > 0 ? "<" : distance.constant < 0 ? ">" : "=";
}
var mined = {
  "=": [["=", "="]],
  "<": [
    ["=", "<"],
    ["<", "*"]
  ],
  ">": [
    ["=", ">"],
    [">", "*"]
  ],
  "*": [["*", "*"]]
};
function stripMine(vectors, position) {
  return vectors.flatMap(
    (v) => mined[v[position]].map((pair) => [...v.slice(0, position), ...pair, ...v.slice(position + 1)])
  );
}
function orderViolation(vectors, nest) {
  for (const vector of vectors) {
    const concurrent = nest.find((l) => l.parallel && vector[l.position] !== "=");
    if (concurrent) return { vector, position: concurrent.position, kind: "parallel" };
    const first = nest.find((l) => vector[l.position] !== "=");
    if (first && vector[first.position] !== "<")
      return { vector, position: first.position, kind: "reversed" };
  }
  return void 0;
}

// ../wesen/cw-r5/src/stdlib/flow/solve-for.ts
function solveFor(eqs, roots, budget) {
  const { lattice: lattice2 } = eqs;
  const values = /* @__PURE__ */ new Map();
  const readers2 = /* @__PURE__ */ new Map();
  const dependencies2 = /* @__PURE__ */ new Map();
  let pending = /* @__PURE__ */ new Set();
  let evaluations = 0;
  let rounds = 0;
  const demand = (key2) => {
    if (!values.has(key2)) {
      values.set(key2, lattice2.bottom());
      readers2.set(key2, /* @__PURE__ */ new Set());
      pending.add(key2);
    }
    return values.get(key2);
  };
  for (const root of roots) demand(root);
  while (pending.size) {
    if (evaluations >= budget.evaluations) return { status: "exhausted", values, evaluations, rounds };
    const batch = pending;
    pending = /* @__PURE__ */ new Set();
    rounds++;
    for (const key2 of batch) {
      if (evaluations >= budget.evaluations) return { status: "exhausted", values, evaluations, rounds };
      pending.delete(key2);
      for (const dependency of dependencies2.get(key2) ?? []) readers2.get(dependency).delete(key2);
      const reads = /* @__PURE__ */ new Set();
      dependencies2.set(key2, reads);
      const old = values.get(key2);
      let next = lattice2.join(
        old,
        eqs.rhs(key2, (other) => {
          const value2 = demand(other);
          reads.add(other);
          readers2.get(other).add(key2);
          return value2;
        })
      );
      evaluations++;
      if (lattice2.equal(old, next)) continue;
      if (eqs.widenAt?.(key2) && lattice2.widen) next = lattice2.widen(old, next);
      values.set(key2, next);
      for (const reader of readers2.get(key2)) pending.add(reader);
    }
  }
  return { status: "stable", values, evaluations, rounds };
}

// ../wesen/cw-r5/src/stdlib/term/terms.ts
function match(sig, p, t, b) {
  if ("op" in p) {
    if (sig.op(t) !== p.op) return false;
    const args = sig.args(t);
    if (args.length !== p.args.length) return false;
    for (let i = 0; i < args.length; i++) if (!match(sig, p.args[i], args[i], b)) return false;
    return true;
  }
  if ("var" in p) {
    b.set(p.var, t);
    return true;
  }
  if ("constVar" in p) {
    if (sig.constant?.(t) === void 0) return false;
    b.set(p.constVar, t);
    return true;
  }
  if ("const" in p) return sig.constant?.(t) === p.const;
  const existing = b.get(p.same);
  return sig.equal ? sig.equal(t, existing) : structuralEqual(sig, t, existing);
}
function indexRules(rules) {
  const index = /* @__PURE__ */ new Map();
  for (const r of rules) {
    const list = index.get(r.lhs.op);
    if (list) list.push(r);
    else index.set(r.lhs.op, [r]);
  }
  return index;
}
function firstMatch(index, sig, t, holds) {
  const list = index.get(sig.op(t));
  if (!list) return void 0;
  for (const r of list) {
    const b = /* @__PURE__ */ new Map();
    if (!match(sig, r.lhs, t, b)) continue;
    if (r.where && !r.where.every((g) => holds(g, b, t))) continue;
    return { rule: r, bindings: b };
  }
  return void 0;
}
function instantiate(tpl, b, build, root = true) {
  if ("var" in tpl) return build.ref(b.get(tpl.var));
  if ("const" in tpl) return build.constant(build.value(tpl.const, b), root, tpl.type);
  return build.make(
    tpl.op,
    tpl.args.map((a) => instantiate(a, b, build, false)),
    root
  );
}
var own = (sig, t) => sig.attr?.(t) ?? String(sig.constant?.(t) ?? "");
function structuralHash(sig, t) {
  const args = sig.args(t);
  return `${sig.op(t)} ${own(sig, t)}(${args.map((a) => structuralHash(sig, a)).join(",")})`;
}
function structuralEqual(sig, a, b) {
  if (sig.op(a) !== sig.op(b) || own(sig, a) !== own(sig, b)) return false;
  const as = sig.args(a), bs = sig.args(b);
  if (as.length !== bs.length) return false;
  for (let i = 0; i < as.length; i++) if (!structuralEqual(sig, as[i], bs[i])) return false;
  return true;
}
function patternVars(p, out = { binds: [], repeats: [] }) {
  if ("var" in p) out.binds.push(p.var);
  else if ("constVar" in p) out.binds.push(p.constVar);
  else if ("same" in p) out.repeats.push(p.same);
  else if ("op" in p) for (const a of p.args) patternVars(a, out);
  return out;
}
function templateVars(t, out = { uses: [], consts: [] }) {
  if ("var" in t) out.uses.push(t.var);
  else if ("const" in t) {
    const n = t.const;
    if (typeof n === "object" && n !== null) {
      if ("log2" in n) out.consts.push(n.log2);
      else out.consts.push(...n.args);
    }
  } else for (const a of t.args) templateVars(a, out);
  return out;
}

// ../wesen/cw-r5/src/stdlib/term/verify.ts
var Rng = class {
  constructor(s) {
    this.s = s;
    if (!this.s) this.s = 625341585;
  }
  next() {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return this.s = x | 0;
  }
};
function product(doms) {
  let out = [[]];
  for (const d of doms) out = out.flatMap((p) => d.map((x) => [...p, x]));
  return out;
}
function campaign(claim2, sem, run2) {
  const domains = sem.variables.map((variable2) => {
    const domain = variable2.domain(0);
    if (domain === null) throw new Error(`campaign: variable ${variable2.name} has no finite domain`);
    return domain;
  });
  const cases = product(domains).filter((env) => sem.holds(env, 0));
  if (!cases.length) throw new Error(`campaign ${claim2}: no case satisfies the side conditions`);
  const names2 = sem.variables.map((variable2) => variable2.name);
  return run2({
    cases,
    lhs: (env) => sem.lhs(env, 0),
    rhs: (env) => sem.rhs(env, 0),
    compare: (lhs, rhs) => sem.agree(lhs, rhs, 0) || {
      ok: false,
      reason: `${JSON.stringify(lhs)} against ${JSON.stringify(rhs)}`
    },
    describeCase: (env) => Object.fromEntries(names2.map((name, i) => [name, env[i]]))
  });
}
function enumerateCases(sem, w) {
  const doms = sem.variables.map((x) => x.domain(w));
  if (doms.some((d) => d === null))
    throw new Error("term.enumerateCases: a variable has no enumerable domain at this width");
  let cases = 0;
  for (const env of product(doms)) {
    if (!sem.holds(env, w)) continue;
    cases++;
    const l = sem.lhs(env, w), r = sem.rhs(env, w);
    if (!sem.agree(l, r, w)) return { verdict: "fail", cases, counterexample: { env, lhs: l, rhs: r, w } };
  }
  return { verdict: "pass", cases };
}
function sampleCases(sem, w, opts) {
  const rng = new Rng(opts.seed ?? 7);
  const values = sem.variables.map((x) => x.values(w));
  const crossed = values.reduce((n, vs) => n * vs.length, 1);
  const cap = opts.cross ?? 2e5;
  let cases = 0, failed;
  const test = (env) => {
    if (!sem.holds(env, w)) return true;
    cases++;
    const l = sem.lhs(env, w), r = sem.rhs(env, w);
    if (!sem.agree(l, r, w)) {
      failed = { env, lhs: l, rhs: r, w };
      return false;
    }
    return true;
  };
  if (crossed <= cap) {
    for (const env of product(values))
      if (!test(env)) return { verdict: "fail", cases, counterexample: failed };
  } else
    for (let i = 0; i < cap; i++) {
      const env = values.map((vs) => vs[(rng.next() >>> 0) % vs.length]);
      if (!test(env)) return { verdict: "fail", cases, counterexample: failed };
    }
  for (let i = 0; i < opts.random; i++) {
    const env = sem.variables.map((x) => x.draw(w, rng));
    if (!test(env)) return { verdict: "fail", cases, counterexample: failed };
  }
  return { verdict: "pass", cases };
}
function exhaustiveCases(sem, w) {
  const vars = sem.variables;
  const full = vars.findIndex((x) => x.domain(w) === null);
  const doms = vars.map((x) => x.domain(w));
  const rest = product(doms.map((d, i) => i === full ? [0] : d));
  const env = new Array(vars.length).fill(0);
  let cases = 0;
  for (const fixed of rest) {
    for (let i = 0; i < vars.length; i++) env[i] = fixed[i];
    if (full < 0) {
      if (!sem.holds(env, w)) continue;
      cases++;
      const l = sem.lhs(env, w), r = sem.rhs(env, w);
      if (!sem.agree(l, r, w))
        return { verdict: "fail", cases, counterexample: { env: [...env], lhs: l, rhs: r, w } };
      continue;
    }
    for (let x = 0; x < 2 ** w; x++) {
      env[full] = vars[full].ofIndex?.(x, w) ?? x;
      const l = sem.lhs(env, w), r = sem.rhs(env, w);
      if (!sem.agree(l, r, w))
        return {
          verdict: "fail",
          cases: cases + x,
          counterexample: { env: [...env], lhs: l, rhs: r, w }
        };
    }
    cases += 2 ** w;
  }
  return { verdict: "pass", cases };
}
function verifyRule(rule, sem, opts = {}) {
  if (typeof rule.rhs === "function")
    return {
      rule: rule.name,
      verdict: "unsound",
      methods: [],
      reason: "the rule-level entry verifies template right-hand sides only; a rule over binders is the domain's to check"
    };
  const { binds } = patternVars(rule.lhs);
  const { uses, consts } = templateVars(rule.rhs);
  const unbound = [...uses, ...consts].filter((x) => !binds.includes(x));
  if (unbound.length)
    return {
      rule: rule.name,
      verdict: "unsound",
      methods: [],
      reason: `the replacement uses ${[...new Set(unbound)].join(", ")}, which the pattern does not bind`
    };
  const slot = new Map(binds.map((name, i) => [name, i]));
  const evalPattern = (p) => {
    if ("var" in p || "constVar" in p || "same" in p) {
      const i = slot.get("var" in p ? p.var : "constVar" in p ? p.constVar : p.same);
      return (env) => env[i];
    }
    if ("const" in p) {
      const v = sem.interpretation.literal(p.const);
      return () => v;
    }
    const kids = p.args.map(evalPattern);
    return (env) => sem.interpretation.value(
      p.op,
      kids.map((k) => k(env))
    );
  };
  const evalTemplate = (t) => {
    if ("var" in t) {
      const i = slot.get(t.var);
      return (env) => env[i];
    }
    if ("const" in t) {
      const v = sem.interpretation.literal(t.const);
      return () => v;
    }
    const kids = t.args.map(evalTemplate);
    return (env) => sem.interpretation.value(
      t.op,
      kids.map((k) => k(env))
    );
  };
  const L = evalPattern(rule.lhs), R = evalTemplate(rule.rhs);
  const agree = sem.agree ?? ((l, r) => l === r);
  const byName = (env) => Object.fromEntries(binds.map((name, i) => [name, env[i]]));
  const campaigns = {
    variables: binds.map((name) => {
      const set = sem.cases[name];
      if (!set) throw new Error(`term.verifyRule: no cases for ${name}`);
      return {
        name,
        domain: () => set.domain,
        values: () => set.values,
        draw: (_w, rng) => set.draw(rng)
      };
    }),
    holds: (env, _w) => (rule.where ?? []).every((g) => sem.holds?.(g, byName(env)) ?? true),
    lhs: (env, _w) => L(env),
    rhs: (env, _w) => R(env),
    agree: (l, r, _w) => agree(l, r)
  };
  const methods = [];
  const fail = (r) => ({
    rule: rule.name,
    verdict: "unsound",
    methods,
    counterexample: {
      bindings: byName(r.counterexample.env),
      lhs: r.counterexample.lhs,
      rhs: r.counterexample.rhs
    }
  });
  const enumerated = campaigns.variables.every((x) => x.domain(0) !== null);
  const total = campaigns.variables.reduce((n, x) => n * (x.domain(0)?.length ?? 0), 1);
  if (enumerated && total <= (opts.enumerate ?? 2 ** 16)) {
    const r = enumerateCases(campaigns, 0);
    methods.push({ method: "exhaustive", verdict: r.verdict, cases: r.cases });
    if (r.verdict === "fail") return fail(r);
  }
  const s = sampleCases(campaigns, 0, {
    random: opts.random ?? 1e5,
    ...opts.seed !== void 0 ? { seed: opts.seed } : {}
  });
  methods.push({ method: "sampled", verdict: s.verdict, cases: s.cases });
  if (s.verdict === "fail") return fail(s);
  return { rule: rule.name, verdict: "sound", methods };
}

// ../wesen/cw-r5/src/stdlib/term/rewrite.ts
function rewriteBottomUp(sig, rebuild, index, t, options = {}) {
  const args = sig.args(t);
  let node = t;
  if (args.length > 0) {
    let changed = false;
    const mapped = args.map((a) => {
      const out = rewriteBottomUp(sig, rebuild, index, a, options);
      if (out !== a) changed = true;
      return out;
    });
    if (changed) node = rebuild.withArgs(t, mapped);
  }
  const m = firstMatch(index, sig, node, options.holds ?? (() => true));
  if (!m) return node;
  return applyRule(m, node, options);
}
function applyRule(m, node, options) {
  const { rhs } = m.rule;
  let to;
  if (typeof rhs === "function") {
    to = rhs(m.bindings, node);
  } else {
    if (!options.build)
      throw Error(`rewrite: rule ${m.rule.name} has a template right-hand side and no build was given`);
    to = instantiate(rhs, m.bindings, options.build);
  }
  options.onRewrite?.(m, node, to);
  return to;
}
function rewriteInnermost(sig, rebuild, index, t, options = {}) {
  const { maxRewrites = 1e4, holds = () => true } = options;
  const frame = (term) => ({ term, args: sig.args(term), rewritten: [] });
  const parents2 = [];
  let current = frame(t);
  let rewrites = 0;
  let exhausted = false;
  for (; ; ) {
    const { term, args, rewritten } = current;
    if (!exhausted && rewritten.length < args.length) {
      parents2.push(current);
      current = frame(args[rewritten.length]);
      continue;
    }
    const node = rewritten.some((child, i) => child !== args[i]) ? rebuild.withArgs(term, rewritten.concat(args.slice(rewritten.length))) : term;
    const match2 = exhausted ? void 0 : firstMatch(index, sig, node, holds);
    if (match2 && rewrites < maxRewrites) {
      current = frame(applyRule(match2, node, options));
      rewrites++;
      continue;
    }
    if (match2) exhausted = true;
    const parent = parents2.pop();
    if (!parent) return { term: node, rewrites, exhausted };
    parent.rewritten.push(node);
    current = parent;
  }
}

// ../wesen/cw-r5/src/stdlib/term/poly.ts
var wrapWord = (c, bits2 = 32) => bits2 >= 32 ? c | 0 : c << 32 - bits2 >> 32 - bits2;
var polyConstant = (c, bits2 = 32) => wrapWord(c, bits2) ? /* @__PURE__ */ new Map([["", wrapWord(c, bits2)]]) : /* @__PURE__ */ new Map();
var polySymbol = (name) => /* @__PURE__ */ new Map([[name, 1]]);
function polyPlus(a, b, sign = 1, bits2 = 32) {
  const out = new Map(a);
  for (const [m, c] of b) {
    const n = wrapWord((out.get(m) ?? 0) + sign * c, bits2);
    if (n) out.set(m, n);
    else out.delete(m);
  }
  return out;
}
function polyTimes(a, b, idempotent, bits2 = 32) {
  const out = /* @__PURE__ */ new Map();
  for (const [ma, ca] of a)
    for (const [mb, cb] of b) {
      let atoms = [...ma ? ma.split("\xB7") : [], ...mb ? mb.split("\xB7") : []].sort();
      if (idempotent) atoms = atoms.filter((x, i) => i === 0 || x !== atoms[i - 1] || !idempotent(x));
      const m = atoms.join("\xB7");
      const n = wrapWord((out.get(m) ?? 0) + Math.imul(ca, cb), bits2);
      if (n) out.set(m, n);
      else out.delete(m);
    }
  return out;
}
function polyModulo(p, k) {
  const out = /* @__PURE__ */ new Map();
  for (const [m, c] of p) if ((c % k + k) % k) out.set(m, (c % k + k) % k);
  return out;
}
function polyConstantValue(p) {
  if (p.size === 0) return 0;
  if (p.size === 1 && p.has("")) return p.get("");
  return void 0;
}
var polyMonomials = (p) => [...p].sort((x, y) => x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
function polyEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [m, c] of a) if (b.get(m) !== c) return false;
  return true;
}
var polyText = (p) => p.size ? [...p].map(([m, c]) => m ? `${c}\xB7${m}` : String(c)).join(" + ") : "0";
function polynomialOf(sig, t, o) {
  const c = sig.constant?.(t), w = o.bits ?? 32;
  if (c !== void 0) return polyConstant(c, w);
  const op = sig.op(t), r = o.ring;
  if (op === r.shl) {
    const [x, k] = sig.args(t);
    const a = polynomialOf(sig, x, o);
    if (!a) return null;
    const amount = sig.constant?.(k);
    if (amount !== void 0)
      return polyTimes(a, polyConstant(2 ** ((amount % w + w) % w), w), o.idempotent, w);
    const f = o.shiftFactor?.(k) ?? null;
    return f ? polyTimes(a, f, o.idempotent, w) : null;
  }
  if (op === r.add || op === r.sub || op === r.mul) {
    const [a, b] = sig.args(t).map((x) => polynomialOf(sig, x, o));
    if (!a || !b) return null;
    return op === r.mul ? polyTimes(a, b, o.idempotent, w) : polyPlus(a, b, op === r.add ? 1 : -1, w);
  }
  return o.atom(t);
}
