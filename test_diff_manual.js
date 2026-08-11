const fs = require('fs');
const v1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8').split('\n').map(l => l.trimEnd());
const v2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8').split('\n').map(l => l.trimEnd());

let i = 0, j = 165; 
let diffs = 0;
while(i < v1.length && j < v2.length) {
    if (v1[i] !== v2[j]) {
        console.log('Diff at v1 line ' + (i+1) + ', v2 line ' + (j+1));
        console.log('v1: ' + v1[i]);
        console.log('v2: ' + v2[j]);
        diffs++;
        if (diffs > 10) break;
    }
    i++; j++;
}
if (diffs === 0) console.log('No diffs found in the overlapping region.');
