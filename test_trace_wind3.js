const fs = require('fs');
const out2 = JSON.parse(fs.readFileSync('out2.json', 'utf8'));
console.log('m:', out2.aliasMap['m']);
