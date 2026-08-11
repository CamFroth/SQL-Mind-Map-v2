const fs = require('fs');
const v1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const lines = v1.split('\n');
for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('flows')) {
        console.log((i+1) + ': ' + lines[i].trim());
    }
}
