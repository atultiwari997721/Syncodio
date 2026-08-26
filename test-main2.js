console.log('Loading...');
const { app } = require('electron');
console.log('app:', typeof app);
if (app && typeof app.quit === 'function') {
  console.log('SUCCESS: app.quit is a function');
  app.quit();
} else {
  console.log('FAIL: app is not the right type');
}
