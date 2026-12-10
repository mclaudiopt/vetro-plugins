'use strict';
// node helpers/notification-center/pack.cjs
// 1. compiles src/*.cs (the commented sources) with the dotnet SDK 3.1;
// 2. writes plugins/notification-center/overlay/ncoverlay.dll.b64 (gzip, then base64).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const here = __dirname;
const shipped = path.join(here, '..', '..', 'plugins', 'notification-center', 'overlay');

cp.execFileSync('dotnet', ['build', here, '-c', 'Release', '-nologo', '-v', 'q'], { stdio: 'inherit' });
const dll = fs.readFileSync(path.join(here, 'bin', 'Release', 'netcoreapp3.1', 'ncoverlay.dll'));
const out = path.join(shipped, 'ncoverlay.dll.b64');
fs.writeFileSync(out, zlib.gzipSync(dll, { level: 9 }).toString('base64'));
console.log(out + ' ' + fs.statSync(out).size + ' bytes (dll ' + dll.length + ')');
