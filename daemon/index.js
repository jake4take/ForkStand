// Entry point: check dependencies first, then load the server.
// server.js is imported dynamically — its static imports need node_modules,
// so a missing `npm install` would otherwise crash with a raw stack trace.
import { printBanner } from './banner.js';
import { preflight } from './preflight.js';

printBanner();
await preflight();
await import('./server.js');
