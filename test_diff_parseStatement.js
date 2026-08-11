const fs = require('fs');
const v1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const v2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8');

const parse1 = v1.substring(v1.indexOf('parseStatement('), v1.indexOf('parseDDL(')).trim();
const parse2 = v2.substring(v2.indexOf('parseStatement('), v2.indexOf('parseDDL(')).trim();

const p1Lines = parse1.split('\n');
const p2Lines = parse2.split('\n');
for (let i=0; i<Math.max(p1Lines.length, p2Lines.length); i++) {
    if ((p1Lines[i] || '').trim() !== (p2Lines[i] || '').trim()) {
        console.log('Diff at line ' + i);
        console.log('v1: ' + (p1Lines[i] || '').trim());
        console.log('v2: ' + (p2Lines[i] || '').trim());
    }
}
