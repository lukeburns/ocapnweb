// Endo's eventual-send and pass-style read SES globals (`assert`,
// `HandledPromise`) when their modules evaluate. Installing them here makes
// `import { ref } from 'ocap-proxy'` work with no setup. Both imports are
// idempotent, and neither calls `lockdown()`: freezing the realm's intrinsics
// is the application's decision. Import '@endo/init' before this package to
// run fully locked down.
import './node-async-hooks.js';
import 'ses';
import '@endo/eventual-send/shim.js';
