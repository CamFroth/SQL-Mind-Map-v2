const fs = require('fs');
const v1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const v2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8');
console.log('v1 srcTable count:', (v1.match(/srcTable/g) || []).length);
console.log('v2 srcTable count:', (v2.match(/srcTable/g) || []).length);
