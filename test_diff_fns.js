const fs = require('fs');
const v1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const v2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8');

// Find extractDependencies in both
const ext1 = v1.substring(v1.indexOf('extractDependencies('), v1.indexOf('parseStatement(')).trim();
const ext2 = v2.substring(v2.indexOf('extractDependencies('), v2.indexOf('parseStatement(')).trim();
console.log('extractDependencies identical?', ext1 === ext2);

const parse1 = v1.substring(v1.indexOf('parseStatement('), v1.indexOf('parseDDL(')).trim();
const parse2 = v2.substring(v2.indexOf('parseStatement('), v2.indexOf('parseDDL(')).trim();
console.log('parseStatement identical?', parse1 === parse2);

const cols1 = v1.substring(v1.indexOf('extractSelectColumns('), v1.indexOf('extractQueryColumnsForTable(')).trim();
const cols2 = v2.substring(v2.indexOf('extractSelectColumns('), v2.indexOf('extractQueryColumnsForTable(')).trim();
console.log('extractSelectColumns identical?', cols1 === cols2);

const query1 = v1.substring(v1.indexOf('extractQueryColumnsForTable(')).trim();
const query2 = v2.substring(v2.indexOf('extractQueryColumnsForTable(')).trim();
// query2 will have different module.exports name, but check length
console.log('extractQueryColumnsForTable length diff:', query1.length - query2.length);
