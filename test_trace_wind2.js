const fs = require('fs');

const code1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const wrap1 = code1 + '\nmodule.exports = ModularSQLParser;';
const parser1 = eval(wrap1);
const parsedData = parser1.parseSQL(fs.readFileSync('query.sql', 'utf8'));

console.log(JSON.stringify(parsedData.tables['severe_weather_events'].columns, null, 2));
