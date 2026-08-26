console.log('main.js loaded');
console.log('typeof require:', typeof require);
const mod = require('electron');
console.log('Electron loaded:', typeof mod, Object.keys(mod).slice(0, 5));
