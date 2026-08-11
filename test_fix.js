const fs = require('fs');

const code2 = fs.readFileSync('C:/AI Dev/SQL Mind Map v2/parser.js', 'utf8');
const wrap2 = code2 + '\nmodule.exports = SQLMindMapParser;';
const parser2 = eval(wrap2);
const parsedData = parser2.parseSQL(fs.readFileSync('query.sql', 'utf8'));

// Apply fix manually for test
for (const tableName of Object.keys(parsedData.tables)) {
    const table = parsedData.tables[tableName];
    const localAliasMap = table.aliasMap || parsedData.aliasMap;
    if (table.columns) {
        table.columns.forEach(col => {
            if (col.tblPrefix) {
                col.srcTable = localAliasMap[col.tblPrefix.toLowerCase()] || col.tblPrefix.toLowerCase();
            }
        });
    }
}

const smsCol = parsedData.tables['main_query_output'].columns.find(c => c.name === 'total_monthly_rain');
console.log('total_monthly_rain srcTable:', smsCol.srcTable);

