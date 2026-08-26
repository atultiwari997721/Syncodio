const electron = require('electron');
console.log('electron type:', typeof electron);
console.log('electron constructor:', electron.constructor.name);
console.log('electron keys:', Object.keys(electron));
console.log('electron.app:', electron.app);
