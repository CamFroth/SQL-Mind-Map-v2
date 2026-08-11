const fs = require('fs');

const code1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const code2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8');

const q = fs.readFileSync('query.sql', 'utf8');

// Load v1
let out1;
try {
    const wrap1 = code1 + '\nmodule.exports = ModularSQLParser;';
    const parser1 = eval(wrap1);
    out1 = parser1.parseSQL(q);
} catch (e) {
    console.log('Error v1:', e);
}

// Load v2
let out2;
try {
    const wrap2 = code2 + '\nmodule.exports = SQLMindMapParser;';
    const parser2 = eval(wrap2);
    out2 = parser2.parseSQL(q);
} catch (e) {
    console.log('Error v2:', e);
}

if (out1) fs.writeFileSync('out1.json', JSON.stringify(out1, null, 2));
if (out2) fs.writeFileSync('out2.json', JSON.stringify(out2, null, 2));
console.log('Done');
