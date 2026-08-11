const fs = require('fs');
const out1 = JSON.parse(fs.readFileSync('out1.json', 'utf8'));
const out2 = JSON.parse(fs.readFileSync('out2.json', 'utf8'));

console.log('out1 main_query_output:', JSON.stringify(out1.tables['main_query_output'], null, 2));
console.log('out2 main_query_output:', JSON.stringify(out2.tables['main_query_output'], null, 2));
