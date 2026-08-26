try {
  console.log('Attempting require electron...');
  const electron = require('electron');
  console.log('Success! electron type:', typeof electron);
  process.exit(0);
} catch (e) {
  console.error('Error:', e.message);
  process.exit(1);
}
