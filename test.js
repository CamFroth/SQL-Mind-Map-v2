const fs = require('fs');
const appCode = fs.readFileSync('app.js', 'utf8');

// replace const SQLMindMapParser with global.SQLMindMapParser
const modifiedCode = appCode.replace('const SQLMindMapParser = {', 'global.SQLMindMapParser = {');

// run modified code
const document = { getElementById: () => null, querySelectorAll: () => [], addEventListener: () => {} };
const window = { addEventListener: () => {} };
const performance = { now: () => 0 };
function addDiagnosticLog() {}

try {
    eval(modifiedCode);
} catch (e) {
    // ignore DOM errors
}

if (global.SQLMindMapParser) {
    const sql = 'SELECT first_name FROM customers';
    const ddl = 'CREATE TABLE customers (first_name VARCHAR);';
    const schemas = global.SQLMindMapParser.parseDDL(ddl);
    const parsed = global.SQLMindMapParser.parseSQL(sql, schemas);
    console.log("Required Cols:", Array.from(global.SQLMindMapParser.extractQueryColumnsForTable(sql, 'customers', parsed)));
    console.log("Main query srcTable for first_name:", parsed.tables['main_query_output'].columns[0].srcTable);
}
